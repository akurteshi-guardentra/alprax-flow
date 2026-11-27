import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';
const sdk=createRequire(import.meta.url)('stellar-sdk');
async function load(file,imports){
 const source=await readFile(new URL(`../../src/services/stellar/${file}`,import.meta.url),'utf8'),exports={};
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,AbortController,TextDecoder,setTimeout,clearTimeout,require(name){assert.ok(Object.hasOwn(imports,name));return imports[name];}},{timeout:1000});return exports;
}
const validator=await load('durable-ledger-evidence.ts',{'stellar-sdk':sdk});
const {recoverDurableTestnetPayment:recover,recoverPendingDurableTestnetPayment:recoverPending}=await load('durable-recovery.ts',{'./durable-ledger-evidence':validator,'stellar-sdk':sdk});
const {createTestnetLedgerLookup}=await load('testnet-ledger-lookup.ts',{});
const owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';
function fixture(){
 const key=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,70)),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,71)).publicKey();
 const tx=new sdk.TransactionBuilder(new sdk.Account(key.publicKey(),'12'),{fee:'100',networkPassphrase:sdk.Networks.TESTNET,timebounds:{minTime:0,maxTime:1795700300}})
  .addOperation(sdk.Operation.payment({destination,asset:sdk.Asset.native(),amount:'1.0000001'})).build();tx.sign(key);
 const row={id,owner_id:owner,network:sdk.Networks.TESTNET,source:key.publicKey(),destination,hash:tx.hash().toString('hex'),amount_stroops:'10000001',max_fee_stroops:'200',source_sequence:'13',max_time:'1795700300',state:'reserved',ledger:null};
 const record={hash:row.hash,ledger_attr:42,successful:true,envelope_xdr:tx.toXDR()};
 const calls=[];let current=true;
 const deps={authenticate:async()=>({ownerId:owner,source:row.source,assertCurrent(){if(!current)throw Error('stale secret');}}),
  read:async(name,args)=>{calls.push(name);assert.equal(args.p_owner,owner);assert.equal(args.p_id,id);return{data:[row],error:null};},
  lookupTestnet:async hash=>{calls.push('lookup');assert.equal(hash,row.hash);return record;},
  confirm:async(name,args)=>{calls.push(name);assert.equal(args.p_owner,owner);assert.equal(args.p_id,id);assert.equal(args.p_hash,record.hash);assert.equal(args.p_source,row.source);assert.equal(args.p_network,sdk.Networks.TESTNET);return{data:[{...row,state:args.p_state,ledger:args.p_ledger}],error:null};}};
 return{row,record,deps,calls,expire(){current=false;}};
}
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
    assert.ok(['read_attempt','read_reserved_attempt'].includes(name));await db.exec('SET ROLE stellar_contract_backend');
    try{
     const result=name==='read_attempt'
      ? await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[args.p_owner,args.p_id])
      : await db.query('SELECT * FROM stellar_attempt_contract.read_reserved_attempt($1,$2,$3)',[args.p_owner,args.p_network,args.p_source]);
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
   assert.equal((await recoverPending(f.deps)).status,'unresolved');assert.equal(confirmations,1);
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
