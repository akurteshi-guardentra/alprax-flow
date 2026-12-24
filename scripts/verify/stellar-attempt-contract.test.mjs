import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

// In-memory only; no credentials, database URLs, network services or historical migrations.
let db;
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const source='G'+'A'.repeat(55),destination='G'+'B'.repeat(55),network='Test SDF Network ; September 2015';
const insert=`INSERT INTO stellar_attempt_contract.attempts
  (owner_id,network,source,destination,hash,amount_stroops,max_fee_stroops,source_sequence,max_time)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`;
const values=()=>[owner,network,source,destination,'ab'.repeat(32),'10000001','100','12','1796000000'];
before(async()=>{db=new PGlite();await db.exec(await readFile(new URL('./fixtures/stellar-attempt-contract.sql',import.meta.url),'utf8'));});
after(async()=>{await db?.close();});
beforeEach(async()=>{await db.exec('RESET ROLE; RESET stellar_contract.owner_id; TRUNCATE stellar_attempt_contract.attempts, stellar_attempt_contract.wallet_mappings');});
const reserve=async(v=values())=>(await db.query(insert,v)).rows[0].id;
const rpc='SELECT * FROM stellar_attempt_contract.reserve_attempt($1,$2,$3,$4,$5,$6,$7,$8,$9)';
async function backend(v=values()){
 await db.exec('SET ROLE stellar_contract_backend');
 try{return(await db.query(rpc,v)).rows[0];}finally{await db.exec('RESET ROLE');}
}
async function mapWallet(){await db.query('INSERT INTO stellar_attempt_contract.wallet_mappings VALUES($1,$2,$3)',[network,source,owner]);}

const confirmationSql='SELECT * FROM stellar_attempt_contract.confirm_attempt($1,$2,$3,$4,$5,$6,$7)';
const confirmationArgs=(id,state='confirmed')=>[owner,id,network,source,values()[4],state,42];
async function confirm(args){
 await db.exec('SET ROLE stellar_contract_confirmer');
 try{return(await db.query(confirmationSql,args)).rows;}finally{await db.exec('RESET ROLE');}
}

test('confirmation sink retains identity and is idempotent for both verified terminal outcomes',async()=>{
 for(const state of ['confirmed','failed']){
  await db.exec('TRUNCATE stellar_attempt_contract.attempts,stellar_attempt_contract.wallet_mappings');
  await mapWallet();const first=await backend();
  const before=(await db.query('SELECT * FROM stellar_attempt_contract.attempts')).rows[0];
  const args=confirmationArgs(first.attempt_id,state);
  const [row]=await confirm(args);assert.deepEqual(row,{...before,state,ledger:42});
  assert.deepEqual(await confirm(args),[row]);assert.equal(Object.hasOwn(row,'newly_reserved'),false);
  for(const [field,value] of [[5,state==='confirmed'?'failed':'confirmed'],[6,43]]){
   const changed=[...args];changed[field]=value;await assert.rejects(confirm(changed),/Terminal evidence conflict/);
  }
  const fresh=values();fresh[4]='cd'.repeat(32);fresh[7]='13';assert.equal((await backend(fresh)).newly_reserved,true);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,2);
 }
});

test('confirmation rejects invalid evidence and all mismatched identities without releasing source',async()=>{
 await mapWallet();const first=await backend();const args=confirmationArgs(first.attempt_id);
 for(const [field,value] of [[0,other],[1,other],[2,'public'],[3,destination],[4,'cd'.repeat(32)],
  [0,null],[1,null],[2,null],[3,null],[4,null],[5,null],[5,'reserved'],[5,'unknown'],[6,null],[6,0],[6,-1]]){
  const changed=[...args];changed[field]=value;await assert.rejects(confirm(changed));
 }
 await db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[other]);
 await assert.rejects(confirm(args),/Owned wallet unavailable/);
 const reassigned=[...args];reassigned[0]=other;await assert.rejects(confirm(reassigned),/Attempt identity conflict/);
 await db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[owner]);
 const row=(await db.query('SELECT * FROM stellar_attempt_contract.attempts')).rows[0];
 assert.equal(row.state,'reserved');assert.equal(row.ledger,null);
 const competing=values();competing[4]='cd'.repeat(32);assert.equal((await backend(competing)).newly_reserved,false);
});

test('confirmation role is isolated from browser/reservation roles and has no direct write privileges',async()=>{
 await mapWallet();const first=await backend();const args=confirmationArgs(first.attempt_id);
 for(const role of ['stellar_contract_reader','stellar_contract_backend']){
  await db.exec(`SET ROLE ${role}`);
  try{await assert.rejects(db.query(confirmationSql,args),/permission denied/);}finally{await db.exec('RESET ROLE');}
 }
 await db.exec('SET ROLE stellar_contract_confirmer');
 try{
  for(const statement of ["UPDATE stellar_attempt_contract.attempts SET state='confirmed',ledger=42",
   'DELETE FROM stellar_attempt_contract.attempts','TRUNCATE stellar_attempt_contract.attempts',
   `UPDATE stellar_attempt_contract.wallet_mappings SET owner_id='${other}'`]){
   await assert.rejects(db.exec(statement),/permission denied/);
  }
  await assert.rejects(db.query(rpc,values()),/permission denied/);
 }finally{await db.exec('RESET ROLE');}
});

test('installed SDK validator and adapter compose with SQL; lost committed reply never grants retry',async()=>{
 const sdk=createRequire(import.meta.url)('@stellar/stellar-sdk');
 async function load(relative,imports){
  const code=await readFile(new URL(relative,import.meta.url),'utf8'),exports={};
  const output=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(output,{exports,require(name){assert.ok(Object.hasOwn(imports,name));return imports[name];}},{timeout:1000});return exports;
 }
 const validator=await load('../../src/services/stellar/reservation-intent.ts',{'@stellar/stellar-sdk':sdk});
 const {reserveDurableTestnetPayment}=await load('../../src/services/stellar/durable-reservation.ts',{'./reservation-intent':validator});
 const authModule=await load('../../supabase/functions/_shared/payment-identity-adapter.ts',{});
 const {createStellarIdentityVerifier}=await load('../../supabase/functions/_shared/stellar-identity-adapter.ts',{'./payment-identity-adapter.ts':authModule});
 const actualSource=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,30)).publicKey(),actualDestination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,31)).publicKey(),now=1795400000;
 const tx=new sdk.TransactionBuilder(new sdk.Account(actualSource,'12'),{fee:'100',networkPassphrase:network,timebounds:{minTime:0,maxTime:now+300}}).addOperation(sdk.Operation.payment({destination:actualDestination,amount:'1.0000001',asset:sdk.Asset.native()})).build();
 const input={envelope:tx.toXDR(),review:{source:actualSource,destination:actualDestination,amount:'1.0000001',maxFeeStroops:'100'}};
 for(const lost of [false,true]){
  await db.exec('TRUNCATE stellar_attempt_contract.attempts,stellar_attempt_contract.wallet_mappings');
  await db.query('INSERT INTO stellar_attempt_contract.wallet_mappings VALUES($1,$2,$3)',[network,actualSource,owner]);
  let loseReply=lost,writes=0;
  const deps={authenticate:undefined,nowSeconds:()=>now,rpc:async(name,args)=>{
   await db.exec('SET ROLE stellar_contract_backend');
   try{
    if(name==='resolve_wallet')return{data:(await db.query('SELECT * FROM stellar_attempt_contract.resolve_wallet($1,$2,$3)',[args.p_owner,args.p_network,args.p_source])).rows,error:null};
    if(name==='reserve_attempt'){
     writes++;const result=await db.query(rpc,['p_owner','p_network','p_source','p_destination','p_hash','p_amount','p_fee','p_sequence','p_max_time'].map(k=>args[k]));
     if(loseReply){loseReply=false;throw Error('Lost committed response');}
     return{data:result.rows,error:null};
    }
    assert.equal(name,'read_attempt');return{data:(await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[args.p_owner,args.p_id])).rows,error:null};
   }finally{await db.exec('RESET ROLE');}
  }};
  let verifiedOwner=owner;
  const verify=createStellarIdentityVerifier({auth:{getUser:async(token)=>{
   assert.equal(token,'synthetic-bearer');return{data:{user:{id:verifiedOwner}},error:null};
  }}},deps.rpc);
  deps.authenticate=()=>verify('synthetic-bearer',actualSource,()=>{});
  verifiedOwner=other;
  await assert.rejects(reserveDurableTestnetPayment(input,deps),/Payment reservation unavailable/);
  assert.equal(writes,0);
  verifiedOwner=owner;
  const first=await reserveDurableTestnetPayment(input,deps);assert.equal(first.kind,lost?'recovery-required':'reserved');assert.equal(writes,1);
  const second=await reserveDurableTestnetPayment(input,deps);assert.equal(second.kind,'recovery-required');assert.equal(typeof second.attemptId,'string');assert.equal(writes,2);
  const rows=(await db.query('SELECT hash,amount_stroops::text AS amount FROM stellar_attempt_contract.attempts')).rows;
  assert.equal(rows.length,1);assert.equal(rows[0].hash,Buffer.from(tx.hash()).toString('hex'));assert.equal(rows[0].amount,'10000001');
 }
});

test('backend reservation requires mapping and grants newly_reserved only once',async()=>{
 await assert.rejects(backend(),/Owned wallet unavailable/);await mapWallet();
 const first=await backend();assert.equal(first.newly_reserved,true);
 const repeated=await backend();assert.equal(repeated.attempt_id,first.attempt_id);assert.equal(repeated.newly_reserved,false);
 const next=values();next[4]='cd'.repeat(32);next[5]='2';const conflict=await backend(next);
 assert.equal(conflict.attempt_id,first.attempt_id);assert.equal(conflict.newly_reserved,false);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,1);
});

test('private wallet lookup binds owner/network/source and denies browser execution',async()=>{
 await mapWallet();
 const lookup='SELECT * FROM stellar_attempt_contract.resolve_wallet($1,$2,$3)';
 await db.exec('SET ROLE stellar_contract_backend');
 try {
  assert.deepEqual((await db.query(lookup,[owner,network,source])).rows,[{owner_id:owner,network,source}]);
  for(const args of [[other,network,source],[owner,'public',source],[owner,network,destination]]){
   assert.equal((await db.query(lookup,args)).rows.length,0);
  }
 } finally {await db.exec('RESET ROLE');}
 await db.exec('SET ROLE stellar_contract_reader');
 try {await assert.rejects(db.query(lookup,[owner,network,source]),/permission denied/);}
 finally {await db.exec('RESET ROLE');}
});

test('lost-response recovery finds the reserved attempt by owned source without writing or granting send',async()=>{
 await mapWallet();const first=await backend();
 const lookup='SELECT * FROM stellar_attempt_contract.read_reserved_attempt($1,$2,$3)';
 const read=async(args)=>{
  await db.exec('SET ROLE stellar_contract_backend');
  try{return(await db.query(lookup,args)).rows;}finally{await db.exec('RESET ROLE');}
 };
 const rows=await read([owner,network,source]);assert.equal(rows.length,1);assert.equal(rows[0].id,first.attempt_id);
 assert.equal(rows[0].state,'reserved');assert.equal(Object.hasOwn(rows[0],'newly_reserved'),false);
 for(const args of [[other,network,source],[owner,'public',source],[owner,network,destination]])assert.equal((await read(args)).length,0);
 await db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[other]);
 assert.equal((await read([owner,network,source])).length,0);assert.equal((await read([other,network,source])).length,0);
 await db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[owner]);
 await db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed',ledger=42 WHERE id=$1",[first.attempt_id]);
 assert.equal((await read([owner,network,source])).length,0);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,1);
 await db.exec('SET ROLE stellar_contract_reader');
 try{await assert.rejects(db.query(lookup,[owner,network,source]),/permission denied/);}finally{await db.exec('RESET ROLE');}
});
test('backend rejects mismatched owner and immutable replay; terminal replay remains recovery',async()=>{
 await mapWallet();const first=await backend();
 const wrong=values();wrong[0]=other;await assert.rejects(backend(wrong),/Owned wallet unavailable/);
 for(const [field,value] of [[3,source],[5,'2'],[6,'101'],[7,'13'],[8,'1796000001']]){
  const changed=values();changed[field]=value;await assert.rejects(backend(changed),/identity conflict/);
 }
 await db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed',ledger=42 WHERE id=$1",[first.attempt_id]);
 const retry=await backend();assert.equal(retry.attempt_id,first.attempt_id);assert.equal(retry.newly_reserved,false);
 const fresh=values();fresh[4]='cd'.repeat(32);fresh[7]='13';assert.equal((await backend(fresh)).newly_reserved,true);
});
test('backend read is owner/mapping scoped; backend cannot provision wallets or directly rewrite attempts',async()=>{
 await mapWallet();const first=await backend();await db.exec('SET ROLE stellar_contract_backend');
 try{
  assert.equal((await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[owner,first.attempt_id])).rows.length,1);
  assert.equal((await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[other,first.attempt_id])).rows.length,0);
  await assert.rejects(db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[other]),/permission denied/);
  await assert.rejects(db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed',ledger=42"),/permission denied/);
 }finally{await db.exec('RESET ROLE');}
 await db.exec('TRUNCATE stellar_attempt_contract.wallet_mappings');await db.exec('SET ROLE stellar_contract_backend');
 try{assert.equal((await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[owner,first.attempt_id])).rows.length,0);}finally{await db.exec('RESET ROLE');}
});
test('reader cannot invoke privileged reservation/read functions',async()=>{
 await mapWallet();const first=await backend();await db.exec('SET ROLE stellar_contract_reader');
 try{
  await assert.rejects(db.query(rpc,values()),/permission denied/);
  await assert.rejects(db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[owner,first.attempt_id]),/permission denied/);
 }finally{await db.exec('RESET ROLE');}
});
test('reassigned mapping cannot expose or bypass an old owner unresolved attempt',async()=>{
 await mapWallet();const first=await backend();
 await db.query('UPDATE stellar_attempt_contract.wallet_mappings SET owner_id=$1',[other]);
 const changed=values();changed[0]=other;changed[4]='cd'.repeat(32);
 await assert.rejects(backend(changed),/Reservation requires reconciliation/);
 await assert.rejects(backend(),/Owned wallet unavailable/);
 await db.exec('SET ROLE stellar_contract_backend');
 try{
  for(const id of [owner,other])assert.equal((await db.query('SELECT * FROM stellar_attempt_contract.read_attempt($1,$2)',[id,first.attempt_id])).rows.length,0);
 }finally{await db.exec('RESET ROLE');}
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,1);
});

test('preserves exact int64 amounts and rejects invalid network/amount/fee/address identities',async()=>{
 const v=values();v[5]='9223372036854775807';await reserve(v);
 assert.equal((await db.query('SELECT amount_stroops::text AS amount FROM stellar_attempt_contract.attempts')).rows[0].amount,v[5]);
 await db.exec('TRUNCATE stellar_attempt_contract.attempts');
 for(const [field,bad] of [[1,'mainnet'],[2,'invalid'],[3,'invalid'],[4,'bad'],[5,'0'],[5,'-1'],[5,'9223372036854775808'],[6,'0'],[6,'4294967296'],[7,'0'],[8,'0']]){
  const invalid=values();invalid[field]=bad;await assert.rejects(reserve(invalid));
 }
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,0);
});
test('blocks another unresolved source even under a different owner and hash',async()=>{
 await reserve();const v=values();v[0]=other;v[4]='cd'.repeat(32);
 await assert.rejects(reserve(v),/one_unresolved_source/);
});
test('retains terminal history, permits next source attempt and never reuses a hash',async()=>{
 const id=await reserve();await db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed',ledger=42 WHERE id=$1",[id]);
 const v=values();v[4]='cd'.repeat(32);v[7]='13';await reserve(v);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,2);
 const duplicate=values();duplicate[2]=destination;await assert.rejects(reserve(duplicate),/unique constraint/);
});
test('requires terminal ledger evidence shape and prevents reopening or rewriting outcomes',async()=>{
 const id=await reserve();
 await assert.rejects(db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed' WHERE id=$1",[id]));
 await assert.rejects(db.query('UPDATE stellar_attempt_contract.attempts SET ledger=42 WHERE id=$1',[id]));
 await db.query("UPDATE stellar_attempt_contract.attempts SET state='failed',ledger=42 WHERE id=$1",[id]);
 for(const change of ["state='reserved',ledger=NULL","state='confirmed'","ledger=43"]){
  await assert.rejects(db.query(`UPDATE stellar_attempt_contract.attempts SET ${change} WHERE id=$1`,[id]),/immutable/);
 }
});
test('forbids identity mutation and deletion',async()=>{
 const id=await reserve();
 for(const change of ["amount_stroops=2","max_fee_stroops=101","source_sequence=13","max_time=1",`owner_id='${other}'`,`destination='${source}'`,`hash='${'cd'.repeat(32)}'`,"created_at=created_at+interval '1 second'"]){
  await assert.rejects(db.query(`UPDATE stellar_attempt_contract.attempts SET ${change} WHERE id=$1`,[id]),/immutable/);
 }
 await assert.rejects(db.query('DELETE FROM stellar_attempt_contract.attempts WHERE id=$1',[id]),/retained/);
});
test('reader sees only synthetic owner rows and cannot mutate or release reservations',async()=>{
 const id=await reserve();await db.exec('SET ROLE stellar_contract_reader');
 try {
  assert.equal((await db.query('SELECT * FROM stellar_attempt_contract.attempts')).rows.length,0);
  await db.query("SELECT set_config('stellar_contract.owner_id',$1,false)",[other]);
  assert.equal((await db.query('SELECT * FROM stellar_attempt_contract.attempts')).rows.length,0);
  await db.query("SELECT set_config('stellar_contract.owner_id',$1,false)",[owner]);
  assert.equal((await db.query('SELECT id FROM stellar_attempt_contract.attempts')).rows[0].id,id);
  await assert.rejects(reserve(),/permission denied/);
  await assert.rejects(db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed',ledger=42 WHERE id=$1",[id]),/permission denied/);
  await assert.rejects(db.query('DELETE FROM stellar_attempt_contract.attempts WHERE id=$1',[id]),/permission denied/);
  await assert.rejects(db.exec('TRUNCATE stellar_attempt_contract.attempts'),/permission denied/);
 }finally{await db.exec('RESET ROLE');}
});
