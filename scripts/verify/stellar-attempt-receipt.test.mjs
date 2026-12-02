import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const exports = {};
vm.runInNewContext(ts.transpileModule(await readFile('src/services/stellar/attempt-journal.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
function fixture() {
 const data=new Map(), source='G'+'A'.repeat(55);
 let check=async()=>{}, current=()=>{};
 let tail=Promise.resolve();
 const deps={storage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)},locks:{request:(_k,_o,fn)=>{const run=tail.then(fn);tail=run.catch(()=>{});return run;}},assertOwner:()=>check(),assertCurrentOwner:()=>current()};
 const create=(owner='owner')=>exports.createStellarAttemptJournal(owner,source,deps);
 return {data,create,setCheck:f=>check=f,setCurrent:f=>current=f,attempt:{hash:'a'.repeat(64),source,destination:'G'+'B'.repeat(55),amount:'1',network:'Test SDF Network ; September 2015'},receipt:{hash:'a'.repeat(64),attemptId:'11111111-1111-4111-8111-111111111111'}};
}
test('receipt survives new journal instance without invalidating signing hold; replay idempotent',async()=>{
 const f=fixture(),j=f.create(),guard=await j.reserve(f.attempt);
 await j.retainReceipt(f.receipt);guard();await j.retainReceipt(f.receipt);guard();
 assert.deepEqual(JSON.parse(JSON.stringify(await f.create().readReceipt())),f.receipt);
 assert.equal(await f.create('other').readReceipt(),null);
 await assert.rejects(f.create().reserve(f.attempt));
});
test('missing hold, wrong hash and malformed receipt cannot be retained',async()=>{
 const f=fixture(),j=f.create();await assert.rejects(j.retainReceipt(f.receipt));await j.reserve(f.attempt);
 for(const r of [{...f.receipt,hash:'b'.repeat(64)},{...f.receipt,attemptId:'bad'},{...f.receipt,attemptId:1}]) await assert.rejects(j.retainReceipt(r));
 assert.equal(await j.readReceipt(),null);
});
test('competing receipt cannot replace first validated association',async()=>{
 const f=fixture(),j=f.create();await j.reserve(f.attempt);
 const results=await Promise.allSettled([j.retainReceipt(f.receipt),f.create().retainReceipt({...f.receipt,attemptId:'22222222-2222-4222-8222-222222222222'})]);
 assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected']);assert.equal((await j.readReceipt()).attemptId,f.receipt.attemptId);
});
test('tampered scope, payment contents, receipt or removed hold fails closed',async()=>{
 for(const mode of ['owner','source','hash','amount','remove','malformed']) {
 const f=fixture(),j=f.create();await j.reserve(f.attempt);await j.retainReceipt(f.receipt);
 const key=[...f.data.keys()].find(k=>!k.endsWith(':receipt')),rk=key+':receipt';
 if(mode==='remove')f.data.delete(key);
 else if(mode==='amount'){const r=JSON.parse(f.data.get(key));r.amount='2';f.data.set(key,JSON.stringify(r));}
 else if(mode==='malformed')f.data.set(rk,'{');
 else {const r=JSON.parse(f.data.get(rk));r[mode==='owner'?'ownerId':mode]='wrong';f.data.set(rk,JSON.stringify(r));}
 await assert.rejects(j.readReceipt());
 }
});
test('receipt read rejects mutation during auth, including stale empty result',async()=>{
 for(const present of [false,true]){const f=fixture(),j=f.create();await j.reserve(f.attempt);if(present)await j.retainReceipt(f.receipt);
 let n=0;f.setCheck(async()=>{if(++n===2){const k=[...f.data.keys()].find(k=>!k.endsWith(':receipt'));f.data.set(k+':receipt','changed');}});
 await assert.rejects(j.readReceipt(),/changed/);}
});
test('logout after write and stale read reject; retained data is never cleared',async()=>{
 const f=fixture(),j=f.create();await j.reserve(f.attempt);let n=0;
 f.setCheck(async()=>{if(++n===3)throw Error('logout');});await assert.rejects(j.retainReceipt(f.receipt),/logout/);
 assert.equal(f.data.size,2);f.setCheck(async()=>{});f.setCurrent(()=>{throw Error('stale');});await assert.rejects(j.readReceipt(),/stale/);
});
test('hold changed while receipt write is awaiting owner recheck is rejected',async()=>{
 const f=fixture(),j=f.create();await j.reserve(f.attempt);let n=0;
 f.setCheck(async()=>{if(++n===3){const key=[...f.data.keys()].find(k=>!k.endsWith(':receipt'));const record=JSON.parse(f.data.get(key));record.amount='2';f.data.set(key,JSON.stringify(record));}});
 await assert.rejects(j.retainReceipt(f.receipt),/changed/);
 assert.equal(f.data.size,2);
});
