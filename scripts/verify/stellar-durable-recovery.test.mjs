import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
const sdk=createRequire(import.meta.url)('stellar-sdk');
async function load(file,imports){
 const source=await readFile(new URL(`../../src/services/stellar/${file}`,import.meta.url),'utf8'),exports={};
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require(name){assert.ok(Object.hasOwn(imports,name));return imports[name];}},{timeout:1000});return exports;
}
const validator=await load('durable-ledger-evidence.ts',{'stellar-sdk':sdk});
const {recoverDurableTestnetPayment:recover}=await load('durable-recovery.ts',{'./durable-ledger-evidence':validator,'stellar-sdk':sdk});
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
