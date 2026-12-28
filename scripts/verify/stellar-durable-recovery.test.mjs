import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';
const sdk=createRequire(import.meta.url)('@stellar/stellar-sdk');
async function load(file,imports,globals={}){
 const relative=file.startsWith('@shared/')?`../../supabase/functions/_shared/${file.slice(8)}`:`../../src/services/stellar/${file}`;
 const source=await readFile(new URL(relative,import.meta.url),'utf8'),exports={};
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,AbortController,TextDecoder,setTimeout,clearTimeout,...globals,require(name){assert.ok(Object.hasOwn(imports,name));return imports[name];}},{timeout:1000});return exports;
}
const validator=await load('durable-ledger-evidence.ts',{'@stellar/stellar-sdk':sdk});
const {recoverDurableTestnetPayment:recover,recoverPendingDurableTestnetPayment:recoverPending,recoverDurableTestnetPaymentByHash:recoverByHash}=await load('durable-recovery.ts',{'./durable-ledger-evidence':validator,'@stellar/stellar-sdk':sdk});
const {createTestnetLedgerLookup}=await load('testnet-ledger-lookup.ts',{});
const {createTestnetExpiryLookup}=await load('testnet-expiry-lookup.ts',{'@stellar/stellar-sdk':sdk},{AbortSignal});
const authModule=await load('@shared/payment-identity-adapter.ts',{});
const identityModule=await load('@shared/stellar-identity-adapter.ts',{'./payment-identity-adapter.ts':authModule});
const runtimeImports={
 '../../../supabase/functions/_shared/stellar-identity-adapter.ts':identityModule,
 './durable-recovery':{recoverDurableTestnetPayment:recover,recoverPendingDurableTestnetPayment:recoverPending,recoverDurableTestnetPaymentByHash:recoverByHash},
 './testnet-ledger-lookup':{createTestnetLedgerLookup},'./testnet-expiry-lookup':{createTestnetExpiryLookup},
};
const {createStellarRecoveryRuntime}=await load('recovery-runtime.ts',runtimeImports);
const owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';
function fixture(){
 const key=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,70)),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,71)).publicKey();
 const tx=new sdk.TransactionBuilder(new sdk.Account(key.publicKey(),'12'),{fee:'100',networkPassphrase:sdk.Networks.TESTNET,timebounds:{minTime:0,maxTime:1795700300}})
  .addOperation(sdk.Operation.payment({destination,asset:sdk.Asset.native(),amount:'1.0000001'})).build();tx.sign(key);
 const row={id,owner_id:owner,network:sdk.Networks.TESTNET,source:key.publicKey(),destination,hash:Buffer.from(tx.hash()).toString('hex'),amount_stroops:'10000001',max_fee_stroops:'200',source_sequence:'13',max_time:'1795700300',state:'reserved',ledger:null};
 const record={hash:row.hash,ledger_attr:42,successful:true,envelope_xdr:tx.toXDR()};
 const calls=[];let current=true;
 const deps={authenticate:async()=>({ownerId:owner,source:row.source,assertCurrent(){if(!current)throw Error('stale secret');}}),
  read:async(name,args)=>{calls.push(name);assert.equal(args.p_owner,owner);assert.equal(args.p_id,id);return{data:[row],error:null};},
  lookupTestnet:async hash=>{calls.push('lookup');assert.equal(hash,row.hash);return record;},
  confirm:async(name,args)=>{calls.push(name);assert.equal(args.p_owner,owner);assert.equal(args.p_id,id);assert.equal(args.p_hash,record.hash);assert.equal(args.p_source,row.source);assert.equal(args.p_network,sdk.Networks.TESTNET);return{data:[{...row,state:args.p_state,ledger:args.p_ledger}],error:null};}};
 return{row,record,deps,calls,expire(){current=false;}};
}
function runtimeFixture(){
 const f=fixture(),controller=new AbortController();
 const request={token:'fixture-token',source:f.row.source,attemptId:id,signal:controller.signal};
 const config={auth:{auth:{getUser:async token=>{assert.equal(token,'fixture-token');return{data:{user:{id:owner}},error:null};}}},
  readRpc:async(name,args)=>name==='resolve_wallet'?{data:[{owner_id:owner,source:f.row.source,network:sdk.Networks.TESTNET}],error:null}:f.deps.read(name,args),
  confirmRpc:f.deps.confirm,fetcher:async()=>responseFor(f.record)};
 return{...f,controller,request,config};
}
function responseFor(record){return new Response(JSON.stringify({hash:record.hash,ledger:record.ledger_attr,successful:record.successful,envelope_xdr:record.envelope_xdr}),{headers:{'content-type':'application/hal+json'}});}
test('server runtime composes explicit bearer verification, owned mapping, lookup and confirmation',async()=>{
 const f=runtimeFixture();const run=createStellarRecoveryRuntime(f.config);
 // Owner/evidence fields supplied by a caller are deliberately not in the API.
 const result=await run({...f.request,ownerId:other,ledger:1});assert.equal(result.status,'confirmed');assert.equal(result.ledger,42);
 assert.deepEqual(f.calls,['read_attempt','confirm_attempt']);
});
test('server runtime rejects denied auth/mapping and pre-aborted request before ledger or confirmation',async()=>{
 for(const mode of ['auth','mapping','abort']){
  const f=runtimeFixture();let fetches=0;f.config.fetcher=async()=>{fetches++;return responseFor(f.record);};
  if(mode==='auth')f.config.auth.auth.getUser=async()=>({data:{user:null},error:{status:401}});
  if(mode==='mapping')f.config.readRpc=async()=>({data:[{owner_id:other,source:f.row.source,network:sdk.Networks.TESTNET}],error:null});
  if(mode==='abort')f.controller.abort();
  assert.equal((await createStellarRecoveryRuntime(f.config)(f.request)).status,'unresolved');assert.equal(fetches,0);assert.equal(f.calls.length,0);
 }
});
test('server deadline stops late authentication from starting private work',async()=>{
 let fire,cleared=false,finishAuth;
 const {createStellarRecoveryRuntime:create}=await load('recovery-runtime.ts',runtimeImports,{setTimeout(fn,ms){assert.equal(ms,15000);fire=fn;return 1;},clearTimeout(){cleared=true;}});
 const f=runtimeFixture();let reads=0;f.config.auth.auth.getUser=()=>new Promise(resolve=>finishAuth=resolve);
 f.config.readRpc=async()=>{reads++;throw Error('unexpected');};
 const pending=create(f.config)(f.request);fire();assert.equal((await pending).status,'unresolved');assert.equal(cleared,true);
 finishAuth({data:{user:{id:owner}},error:null});await new Promise(resolve=>setImmediate(resolve));assert.equal(reads,0);
});
test('server abort during ledger lookup prevents confirmation despite a late valid response',async()=>{
 const f=runtimeFixture();let finishFetch,started;
 const ready=new Promise(resolve=>started=resolve);f.config.fetcher=()=>{started();return new Promise(resolve=>finishFetch=resolve);};
 const pending=createStellarRecoveryRuntime(f.config)(f.request);await ready;f.controller.abort();assert.equal((await pending).status,'unresolved');
 finishFetch(responseFor(f.record));await new Promise(resolve=>setImmediate(resolve));assert.ok(!f.calls.includes('confirm_attempt'));
});
test('valid observations persist exact confirmed/failed state and return no send capability',async()=>{
 for(const successful of [true,false]){
  const f=fixture();f.record.successful=successful;const result=await recover(id,f.deps);
  assert.equal(result.status,successful?'confirmed':'failed');assert.equal(result.ledger,42);assert.equal(result.attemptId,id);assert.ok(Object.isFrozen(result));
  assert.deepEqual(f.calls,['read_attempt','lookup','confirm_attempt']);assert.deepEqual(Object.keys(result).sort(),['attemptId','hash','ledger','status']);
 }
});

test('source-based recovery resolves lost ID through an owned pending row and exact re-read',async()=>{
 const f=fixture(),read=f.deps.read;
 f.deps.read=async(name,args)=>{
  if(name==='read_reserved_attempt'){
   f.calls.push(name);assert.equal(args.p_owner,owner);assert.equal(args.p_source,f.row.source);assert.equal(args.p_network,sdk.Networks.TESTNET);
   return{data:[{...f.row}],error:null};
  }return read(name,args);
 };
 assert.equal((await recoverPending(f.deps)).status,'confirmed');
 assert.deepEqual(f.calls,['read_reserved_attempt','read_attempt','lookup','confirm_attempt']);
});
test('absent/mismatched pending identity or expired session never grants replacement send',async()=>{
 for(const mode of ['empty','multiple','owner','state','ledger','stale','throw']){
  const f=fixture();f.deps.read=async()=>{
   if(mode==='throw')throw Error('private');if(mode==='stale')f.expire();
   const row={...f.row};if(mode==='owner')row.owner_id=other;if(mode==='state')row.state='confirmed';if(mode==='ledger')row.ledger=42;
   return{data:mode==='empty'?[]:mode==='multiple'?[row,row]:[row],error:null};
  };
  const result=await recoverPending(f.deps);assert.equal(result.status,'unresolved');assert.deepEqual(Object.keys(result),['status']);assert.equal(f.calls.length,0);
 }
});
test('identity and malformed stored records fail closed before ledger access',async()=>{
 for(const [field,value] of [['id',other],['owner_id',other],['network',sdk.Networks.PUBLIC],['hash','bad'],['source','bad'],['amount_stroops',null],['state','unknown'],['ledger',42]]){
  const f=fixture();f.row[field]=value;assert.equal((await recover(id,f.deps)).status,'unresolved');assert.ok(!f.calls.includes('lookup'),field);
 }
 const f=fixture();assert.equal((await recover('bad',f.deps)).status,'unresolved');assert.equal(f.calls.length,0);
 f.deps.authenticate=async()=>{throw Error('private');};assert.equal((await recover(id,f.deps)).status,'unresolved');assert.equal(f.calls.length,0);
});
test('timeout/missing/mismatched ledger evidence never confirms',async()=>{
 for(const observation of [null,{},'404']){
  const f=fixture();f.deps.lookupTestnet=async()=>observation;assert.equal((await recover(id,f.deps)).status,'unresolved');assert.ok(!f.calls.includes('confirm_attempt'));
 }
 const f=fixture();f.record.hash='cd'.repeat(32);assert.equal((await recover(id,f.deps)).status,'unresolved');assert.ok(!f.calls.includes('confirm_attempt'));
 const timed=fixture();timed.deps.lookupTestnet=async()=>{throw Error('timeout');};assert.equal((await recover(id,timed.deps)).status,'unresolved');assert.ok(!timed.calls.includes('confirm_attempt'));
});
test('stale identities around every await cannot publish terminal results',async()=>{
 for(const step of ['authenticate','read','lookupTestnet','confirm']){
  const f=fixture(),original=f.deps[step];f.deps[step]=async(...args)=>{const result=await original(...args);f.expire();return result;};
  assert.equal((await recover(id,f.deps)).status,'unresolved');
  if(step!=='confirm')assert.ok(!f.calls.includes('confirm_attempt'));
 }
});
test('mutable read objects cannot substitute stored intent across ledger lookup',async()=>{
 const f=fixture(),lookup=f.deps.lookupTestnet;
 f.deps.lookupTestnet=async hash=>{const result=await lookup(hash);f.row.amount_stroops='2';return result;};
 assert.equal((await recover(id,f.deps)).status,'unresolved');
});
test('lost confirmation reply or altered returned identity stays unresolved without retry',async()=>{
 for(const mode of ['throw','error','empty','mismatch']){
  const f=fixture();let count=0;f.deps.confirm=async()=>{count++;if(mode==='throw')throw Error('private');return{error:mode==='error'?{}:null,data:mode==='empty'?[]:[{...f.row,state:'confirmed',ledger:42,owner_id:other}]};};
  assert.equal((await recover(id,f.deps)).status,'unresolved');assert.equal(count,1);
 }
});
test('terminal replay requires matching fresh ledger evidence and current SQL ownership',async()=>{
 const f=fixture();f.row.state='confirmed';f.row.ledger=42;assert.equal((await recover(id,f.deps)).status,'confirmed');
 f.record.successful=false;f.calls.length=0;assert.equal((await recover(id,f.deps)).status,'unresolved');assert.ok(!f.calls.includes('confirm_attempt'));
 f.record.successful=true;f.deps.confirm=async()=>({data:null,error:{message:'mapping changed'}});assert.equal((await recover(id,f.deps)).status,'unresolved');
});

test('actual SQL recovery persists once, survives lost confirmation reply and rejects reassigned mapping',async()=>{
 const db=new PGlite();
 try{
  await db.exec(await readFile(new URL('./fixtures/stellar-attempt-contract.sql',import.meta.url),'utf8'));
  for(const successful of [true,false]){
   await db.exec('TRUNCATE stellar_attempt_contract.attempts,stellar_attempt_contract.wallet_mappings');
   const f=fixture();f.record.successful=successful;
   f.deps.lookupTestnet=createTestnetLedgerLookup(async(url,options)=>{
    assert.equal(url,`https://horizon-testnet.stellar.org/transactions/${f.row.hash}`);assert.equal(options.method,'GET');
    return new Response(JSON.stringify({hash:f.record.hash,ledger:f.record.ledger_attr,successful:f.record.successful,envelope_xdr:f.record.envelope_xdr}),{headers:{'content-type':'application/json'}});
   });
   await db.query('INSERT INTO stellar_attempt_contract.wallet_mappings VALUES($1,$2,$3)',[f.row.network,f.row.source,owner]);
   await db.exec('SET ROLE stellar_contract_backend');
   let attemptId;
   try{
    const reserved=await db.query('SELECT * FROM stellar_attempt_contract.reserve_attempt($1,$2,$3,$4,$5,$6,$7,$8,$9)',
     [owner,f.row.network,f.row.source,f.row.destination,f.row.hash,f.row.amount_stroops,f.row.max_fee_stroops,f.row.source_sequence,f.row.max_time]);
    attemptId=reserved.rows[0].attempt_id;assert.equal(reserved.rows[0].newly_reserved,true);
   }finally{await db.exec('RESET ROLE');}
   f.deps.read=async(name,args)=>{
    assert.ok(['read_attempt','read_reserved_attempt','resolve_wallet'].includes(name));await db.exec('SET ROLE stellar_contract_backend');
    try{
     const result=name==='read_attempt'
      ? await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[args.p_owner,args.p_id])
      : name==='read_reserved_attempt'
       ? await db.query('SELECT * FROM stellar_attempt_contract.read_reserved_attempt($1,$2,$3)',[args.p_owner,args.p_network,args.p_source])
       : await db.query('SELECT * FROM stellar_attempt_contract.resolve_wallet($1,$2,$3)',[args.p_owner,args.p_network,args.p_source]);
     return{data:result.rows,error:null};
    }finally{await db.exec('RESET ROLE');}
   };
   let loseReply=true,confirmations=0;
   f.deps.confirm=async(name,args)=>{
    assert.equal(name,'confirm_attempt');confirmations++;await db.exec('SET ROLE stellar_contract_confirmer');
    try{
     const data=(await db.query('SELECT * FROM stellar_attempt_contract.confirm_attempt($1,$2,$3,$4,$5,$6,$7)',
      [args.p_owner,args.p_id,args.p_network,args.p_source,args.p_hash,args.p_state,args.p_ledger])).rows;
     if(loseReply){loseReply=false;throw Error('committed response lost');}return{data,error:null};
    }finally{await db.exec('RESET ROLE');}
   };
   let authentications=0;
   const runtime=createStellarRecoveryRuntime({
    auth:{auth:{getUser:async token=>{authentications++;assert.equal(token,'fixture-token');return{data:{user:{id:owner}},error:null};}}},
    readRpc:f.deps.read,confirmRpc:f.deps.confirm,fetcher:async()=>responseFor(f.record),
   });
   assert.equal((await runtime({token:'fixture-token',source:f.row.source,signal:new AbortController().signal})).status,'unresolved');
   assert.equal(authentications,1);assert.equal(confirmations,1);
   const expected=successful?'confirmed':'failed';
   const stored=(await db.query('SELECT state,ledger FROM stellar_attempt_contract.attempts')).rows;
   assert.deepEqual(stored,[{state:expected,ledger:42}]);
   const replay=await recover(attemptId,f.deps);assert.equal(replay.status,expected);assert.equal(replay.ledger,42);assert.equal(confirmations,2);
   assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,1);
   // Mapping changes while trusted lookup awaits must deny even a terminal replay.
   const lookup=f.deps.lookupTestnet;
   f.deps.lookupTestnet=async hash=>{const observation=await lookup(hash);await db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[other]);return observation;};
   assert.equal((await recover(attemptId,f.deps)).status,'unresolved');
   assert.deepEqual((await db.query('SELECT state,ledger FROM stellar_attempt_contract.attempts')).rows,stored);
  }
 }finally{await db.close();}
});

const bodyReader=await load('@shared/bounded-json-body.ts',{});
const {createStellarRecoveryHandler}=await load('recovery-handler.ts',{'../../../supabase/functions/_shared/bounded-json-body.ts':bodyReader},{Response});
function httpRequest(body,headers={}){return new Request('https://fixture.invalid/recover',{method:'POST',headers:{Authorization:'Bearer fixture-token','Content-Type':'application/json',...headers},body:JSON.stringify(body)});}
test('HTTP recovery composes authenticated runtime and strips no forbidden caller authority',async()=>{
 const f=runtimeFixture();const handler=createStellarRecoveryHandler(createStellarRecoveryRuntime(f.config));
 const result=await handler(httpRequest({source:f.row.source,attemptId:id}));
 assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'no-store');
 assert.equal((await result.json()).status,'confirmed');assert.deepEqual(f.calls,['read_attempt','confirm_attempt']);
});
test('HTTP invalid input cannot reach runtime',async()=>{
 let calls=0;const handler=createStellarRecoveryHandler(async()=>{calls++;return{status:'unresolved'};});const source=fixture().row.source;
 for(const body of [null,[],{}, {source,ownerId:owner},{source,network:sdk.Networks.TESTNET},{source,ledger:1},{source,attemptId:null},{source,attemptId:'bad'},{source:'bad'},{source,extra:'x'.repeat(5000)}]){
  assert.equal((await handler(httpRequest(body))).status,400);
 }
 assert.equal((await handler(httpRequest({source},{Authorization:''}))).status,401);
 assert.equal((await handler(httpRequest({source},{'Content-Type':'text/plain'}))).status,415);
 const method=await handler(new Request('https://fixture.invalid'));assert.equal(method.status,405);assert.equal(method.headers.get('allow'),'POST');assert.equal(calls,0);
});
test('HTTP pending request preserves signal and unresolved response without leaking errors',async()=>{
 const source=fixture().row.source;let seen;
 const handler=createStellarRecoveryHandler(async request=>{seen=request;return{status:'unresolved'};});
 const request=httpRequest({source});const response=await handler(request);
 assert.equal((await response.json()).status,'unresolved');assert.equal(seen.signal,request.signal);assert.equal(seen.attemptId,undefined);
 const failed=await createStellarRecoveryHandler(async()=>{throw Error('secret');})(httpRequest({source}));
 assert.equal(failed.status,503);assert.equal(await failed.text(),' {"status":"unresolved"}'.trim());
});
test('HTTP stalled body is bounded and cancelled without runtime work',async()=>{
 let cancelled=false,calls=0;const stream=new ReadableStream({cancel(){cancelled=true;return new Promise(()=>{});}});
 const request=new Request('https://fixture.invalid',{method:'POST',duplex:'half',headers:{Authorization:'Bearer fixture-token','Content-Type':'application/json'},body:stream});
 const response=await createStellarRecoveryHandler(async()=>{calls++;return{status:'unresolved'};},5)(request);
 assert.equal(response.status,408);assert.equal(calls,0);assert.equal(cancelled,true);
});

test('HTTP abort suppresses late terminal replies and pre-abort skips runtime',async()=>{
 const source=fixture().row.source, controller=new AbortController();let complete,started;
 const ready=new Promise(resolve=>{started=resolve;});
 const handler=createStellarRecoveryHandler(async()=>{started();return new Promise(resolve=>{complete=resolve;});});
 const request=new Request(httpRequest({source}),{signal:controller.signal});const pending=handler(request);await ready;controller.abort();complete({status:'confirmed',attemptId:id,hash:'a'.repeat(64),ledger:42});
 assert.equal((await pending).status,408);
 let calls=0;assert.equal((await createStellarRecoveryHandler(async()=>{calls++;return{status:'unresolved'};})(new Request(httpRequest({source}),{signal:controller.signal}))).status,408);assert.equal(calls,0);
});

const reservationIntent=await load('reservation-intent.ts',{'@stellar/stellar-sdk':sdk});
const reservation=await load('durable-reservation.ts',{'./reservation-intent':reservationIntent});
const reservationImports={'../../../supabase/functions/_shared/stellar-identity-adapter.ts':identityModule,'./durable-reservation':reservation};
const {createStellarReservationRuntime}=await load('reservation-runtime.ts',reservationImports);
function reservationFixture(){
 const f=runtimeFixture(),tx=sdk.TransactionBuilder.fromXDR(f.record.envelope_xdr,sdk.Networks.TESTNET);tx.signatures.splice(0);
 const request={token:'fixture-token',signal:f.controller.signal,envelope:tx.toXDR(),review:{source:f.row.source,destination:f.row.destination,amount:'1.0000001',maxFeeStroops:'200'}};
 return{...f,request};
}
test('reservation runtime uses verified mapping and actual private SQL; replay never grants fresh reservation',async()=>{
 const db=new PGlite(),f=reservationFixture();
 try{
 await db.exec(await readFile(new URL('./fixtures/stellar-attempt-contract.sql',import.meta.url),'utf8'));
 const calls=[];const rpc=async(name,a)=>{
 calls.push(name);await db.exec('SET ROLE stellar_contract_backend');
 try{let r;
 if(name==='resolve_wallet')r=await db.query('SELECT * FROM stellar_attempt_contract.resolve_wallet($1,$2,$3)',[a.p_owner,a.p_network,a.p_source]);
 else if(name==='read_attempt')r=await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[a.p_owner,a.p_id]);
 else {assert.equal(name,'reserve_attempt');r=await db.query('SELECT * FROM stellar_attempt_contract.reserve_attempt($1,$2,$3,$4,$5,$6,$7,$8,$9)',[a.p_owner,a.p_network,a.p_source,a.p_destination,a.p_hash,a.p_amount,a.p_fee,a.p_sequence,a.p_max_time]);}
 return{data:r.rows,error:null};}finally{await db.exec('RESET ROLE');}};
 const run=createStellarReservationRuntime({auth:f.config.auth,rpc,nowSeconds:()=>1795700100});
 assert.equal((await run(f.request)).kind,'recovery-required');assert.deepEqual(calls,['resolve_wallet']);
 // Administrator-seeded fixture only: no claim of deployed/proven ownership provisioning.
 await db.query('INSERT INTO stellar_attempt_contract.wallet_mappings VALUES($1,$2,$3)',[sdk.Networks.TESTNET,f.row.source,owner]);calls.length=0;
 const http=await createStellarReservationHandler(run)(httpRequest(reservationBody(f)));assert.equal(http.status,200);const first=await http.json();assert.equal(first.kind,'reserved');assert.equal(first.intent.hash,f.row.hash);assert.deepEqual(calls,['resolve_wallet','reserve_attempt','read_attempt']);
 assert.equal((await run(f.request)).kind,'recovery-required');
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,1);
 await db.exec('TRUNCATE stellar_attempt_contract.attempts');
 let loseReply=true;const lost=createStellarReservationRuntime({auth:f.config.auth,nowSeconds:()=>1795700100,rpc:async(name,args)=>{const result=await rpc(name,args);if(name==='reserve_attempt'&&loseReply){loseReply=false;throw Error('committed reply lost');}return result;}});
 assert.equal((await lost(f.request)).kind,'recovery-required');
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,1);
 assert.equal((await lost(f.request)).kind,'recovery-required');
 await db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[other]);calls.length=0;
 assert.equal((await run(f.request)).kind,'recovery-required');assert.deepEqual(calls,['resolve_wallet']);
 }finally{await db.close();}
});
test('reservation deadline stops late verified identity from starting private work',async()=>{
 let finish,fire;const auth={auth:{getUser:()=>new Promise(resolve=>{finish=resolve;})}};let calls=0;
 const module=await load('reservation-runtime.ts',reservationImports,{setTimeout(fn){fire=fn;return 1;},clearTimeout(){}});
 const f=reservationFixture(),run=module.createStellarReservationRuntime({auth,rpc:async()=>{calls++;throw Error('unexpected');},nowSeconds:()=>1795700100});
 const pending=run(f.request);fire();assert.equal((await pending).kind,'recovery-required');finish({data:{user:{id:owner}},error:null});await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,0);
});
test('reservation abort during write retains uncertainty and never reads or grants fresh signing',async()=>{
 const f=reservationFixture();let finish,started;const ready=new Promise(resolve=>{started=resolve;});const calls=[];
 const rpc=async(name)=>{calls.push(name);if(name==='resolve_wallet')return{data:[{owner_id:owner,source:f.row.source,network:sdk.Networks.TESTNET}],error:null};started();return new Promise(resolve=>{finish=resolve;});};
 const pending=createStellarReservationRuntime({auth:f.config.auth,rpc,nowSeconds:()=>1795700100})(f.request);await ready;f.controller.abort();assert.equal((await pending).kind,'recovery-required');finish({data:[{attempt_id:id,newly_reserved:true}],error:null});await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls,['resolve_wallet','reserve_attempt']);
});
const {createStellarReservationHandler}=await load('reservation-handler.ts',{'@stellar/stellar-sdk':sdk,'../../../supabase/functions/_shared/bounded-json-body.ts':bodyReader},{Response});
function reservationBody(f){return{envelope:f.request.envelope,...f.request.review};}
test('reservation HTTP forwards only intent fields and authenticated token with no-store replies',async()=>{
 const f=reservationFixture();let seen;const handler=createStellarReservationHandler(async input=>{seen=input;return{kind:'recovery-required'};});
 const request=httpRequest(reservationBody(f));const response=await handler(request);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(seen.token,'fixture-token');assert.equal(seen.envelope,f.request.envelope);assert.deepEqual(JSON.parse(JSON.stringify(seen.review)),f.request.review);assert.equal(seen.signal,request.signal);
});
test('reservation HTTP rejects caller authority, malformed requests and oversized bodies without runtime calls',async()=>{
 const f=reservationFixture();let calls=0;const handler=createStellarReservationHandler(async()=>{calls++;return{kind:'recovery-required'};});
 for(const body of [{...reservationBody(f),ownerId:owner},{...reservationBody(f),network:sdk.Networks.PUBLIC},{...reservationBody(f),source:'bad'},{...reservationBody(f),envelope:''},{...reservationBody(f),amount:1},{...reservationBody(f),envelope:'x'.repeat(4097)},{}])assert.equal((await handler(httpRequest(body))).status,400);
 assert.equal((await handler(httpRequest(reservationBody(f),{Authorization:''}))).status,401);assert.equal((await handler(httpRequest(reservationBody(f),{'Content-Type':'text/plain'}))).status,415);assert.equal((await handler(new Request('https://fixture.invalid'))).status,405);assert.equal(calls,0);
});
test('reservation HTTP sanitizes runtime failure and suppresses late successful replies after abort',async()=>{
 const f=reservationFixture();const failed=await createStellarReservationHandler(async()=>{throw Error('secret');})(httpRequest(reservationBody(f)));assert.equal(failed.status,503);assert.deepEqual(await failed.json(),{kind:'recovery-required'});
 const controller=new AbortController();const response=await createStellarReservationHandler(async()=>{controller.abort();return{kind:'reserved',attemptId:id,intent:{}};})(new Request(httpRequest(reservationBody(f)),{signal:controller.signal}));assert.equal(response.status,408);assert.deepEqual(await response.json(),{kind:'recovery-required'});
});

test('client transport crosses real HTTP handlers and SQL reservation/recovery with lost terminal reply',async()=>{
 const db=new PGlite(),f=reservationFixture();
 try {
  await db.exec(await readFile(new URL('./fixtures/stellar-attempt-contract.sql',import.meta.url),'utf8'));
  await db.query('INSERT INTO stellar_attempt_contract.wallet_mappings VALUES($1,$2,$3)',[sdk.Networks.TESTNET,f.row.source,owner]);
  const rpc=async(name,a)=>{
   await db.exec(name==='confirm_attempt'?'SET ROLE stellar_contract_confirmer':'SET ROLE stellar_contract_backend');
   try {
    let r;
    switch(name){
     case 'resolve_wallet':r=await db.query('SELECT * FROM stellar_attempt_contract.resolve_wallet($1,$2,$3)',[a.p_owner,a.p_network,a.p_source]);break;
     case 'reserve_attempt':r=await db.query('SELECT * FROM stellar_attempt_contract.reserve_attempt($1,$2,$3,$4,$5,$6,$7,$8,$9)',[a.p_owner,a.p_network,a.p_source,a.p_destination,a.p_hash,a.p_amount,a.p_fee,a.p_sequence,a.p_max_time]);break;
     case 'read_attempt':r=await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[a.p_owner,a.p_id]);break;
     case 'read_reserved_attempt':r=await db.query('SELECT * FROM stellar_attempt_contract.read_reserved_attempt($1,$2,$3)',[a.p_owner,a.p_network,a.p_source]);break;
     case 'confirm_attempt':r=await db.query('SELECT * FROM stellar_attempt_contract.confirm_attempt($1,$2,$3,$4,$5,$6,$7)',[a.p_owner,a.p_id,a.p_network,a.p_source,a.p_hash,a.p_state,a.p_ledger]);break;
     default:throw Error('Unexpected RPC');
    }
    return {data:r.rows,error:null};
   } finally {await db.exec('RESET ROLE');}
  };
  const handlers={
   '/reserve':createStellarReservationHandler(createStellarReservationRuntime({auth:f.config.auth,rpc,nowSeconds:()=>1795700100})),
   '/recover':createStellarRecoveryHandler(createStellarRecoveryRuntime({auth:f.config.auth,readRpc:rpc,confirmRpc:rpc,fetcher:async()=>responseFor(f.record)})),
  };
  const {createPaymentTransport}=await load('payment-transport.ts',{}, {URL,TextEncoder});
  let loseConfirmation=true,requests=0;
  const transport=createPaymentTransport({reserveUrl:'https://fixture.invalid/reserve',recoverUrl:'https://fixture.invalid/recover'},async(url,init)=>{
   requests++;const request=new Request(url,init),path=new URL(url).pathname;
   assert.equal(request.headers.get('authorization'),'Bearer fixture-token');
   const response=await handlers[path](request);
   if(path==='/recover'&&loseConfirmation){loseConfirmation=false;throw Error('lost HTTP response after commit');}
   return response;
  });
  const sessionModule=await load('wallet-session.ts',{});
  const authTransport=await load('authenticated-payment-transport.ts',{'./wallet-session':sessionModule});
  const {recoverAuthenticatedPayment}=await load('authenticated-payment-recovery.ts',{'./authenticated-payment-transport':authTransport});
  const session={user:{id:owner},access_token:'fixture-token',refresh_token:'fixture-refresh',expires_at:Math.floor(Date.now()/1000)+300};
  const config={auth:{onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),getSession:async()=>({data:{session},error:null}),getUser:async token=>{assert.equal(token,'fixture-token');return{data:{user:{id:owner}},error:null};}},transport,assertSelectedAccount(){}};
  const signal=new AbortController().signal;
  const reserved=await authTransport.requestAuthenticatedPayment(owner,{kind:'reserve',envelope:f.request.envelope,review:f.request.review},signal,config);
  assert.equal(reserved.kind,'reserved');assert.equal(reserved.intent.hash,f.row.hash);
  assert.equal((await db.query('SELECT state FROM stellar_attempt_contract.attempts')).rows[0].state,'reserved');
  const known={hash:f.row.hash,attemptId:reserved.attemptId};
  assert.equal((await recoverAuthenticatedPayment(owner,f.row.source,known,signal,config)).status,'unresolved');
  assert.deepEqual((await db.query('SELECT state,ledger FROM stellar_attempt_contract.attempts')).rows,[{state:'confirmed',ledger:42}]);
  const recovered=await recoverAuthenticatedPayment(owner,f.row.source,known,signal,config);
  assert.equal(recovered.status,'confirmed');assert.equal(recovered.attemptId,reserved.attemptId);assert.equal(recovered.hash,f.row.hash);assert.equal(recovered.ledger,42);
  assert.equal(requests,3); // no automatic request retry after lost reply
  assert.equal((await authTransport.requestAuthenticatedPayment(owner,{kind:'reserve',envelope:f.request.envelope,review:f.request.review},signal,config)).kind,'recovery-required');
  await db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[other]);
  assert.equal((await recoverAuthenticatedPayment(owner,f.row.source,known,signal,config)).status,'unresolved');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,1);
 } finally {await db.close();}
});
