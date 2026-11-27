import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const source=await readFile(new URL('../../src/services/stellar/testnet-ledger-lookup.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function load(timers={setTimeout,clearTimeout}){
 const exports={};vm.runInNewContext(code,{exports,AbortController,TextDecoder,fetch(){throw Error('No real network');},...timers});return exports.createTestnetLedgerLookup;
}
const create=load(),hash='ab'.repeat(32);
const body=()=>({hash,ledger:42,successful:true,envelope_xdr:'synthetic'});
const response=data=>new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json; charset=utf-8'}});
test('accepts Horizon HAL JSON observed from the live testnet endpoint',async()=>{
 const lookup=create(async()=>new Response(JSON.stringify(body()),{headers:{'content-type':'application/hal+json; charset=utf-8'}}));
 assert.equal((await lookup(hash)).ledger_attr,42);
});
test('pins GET to testnet, excludes credentials/redirects and normalizes only raw ledger',async()=>{
 let calls=0,signal;
 const lookup=create(async(url,options)=>{calls++;assert.equal(url,`https://horizon-testnet.stellar.org/transactions/${hash}`);assert.equal(options.method,'GET');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');assert.equal(options.headers.Authorization,undefined);signal=options.signal;return response({...body(),ledger_attr:999,secret:'discard'});});
 const value=await lookup(hash);assert.equal(value.ledger_attr,42);assert.ok(Object.isFrozen(value));assert.deepEqual(Object.keys(value).sort(),['envelope_xdr','hash','ledger_attr','successful']);assert.equal(calls,1);assert.equal(signal.aborted,true);
});
test('invalid hashes never make requests',async()=>{
 let calls=0;const lookup=create(async()=>{calls++;return response(body());});
 for(const bad of ['',null,'../','A'.repeat(64),hash+'?x'])await assert.rejects(lookup(bad),/Testnet ledger unavailable/);
 assert.equal(calls,0);
});
test('HTTP errors, redirect, malformed and oversize responses are sanitized without retries',async()=>{
 for(const make of [()=>new Response('',{status:404}),()=>new Response('',{status:302,headers:{location:'https://example.com'}}),
  ()=>new Response('{}',{headers:{'content-type':'text/html'}}),()=>response({...body(),ledger:undefined,ledger_attr:42}),
  ()=>response({...body(),successful:'true'}),()=>response({...body(),hash:'cd'.repeat(32)}),
  ()=>response({...body(),envelope_xdr:'x'.repeat(16385)}),()=>response({padding:'x'.repeat(131073)}),
  ()=>new Response('{',{headers:{'content-type':'application/json'}})]){
  let calls=0;await assert.rejects(create(async()=>{calls++;return make();})(hash),/^Error: Testnet ledger unavailable$/);assert.equal(calls,1);
 }
 await assert.rejects(create(async()=>{throw Error('secret');})(hash),/^Error: Testnet ledger unavailable$/);
});
test('deadline covers stalled headers and stalled body even when transport ignores abort',async()=>{
 for(const stalledBody of [false,true]){
  let fire,cleared=false,signal;
  const factory=load({setTimeout(fn,ms){assert.equal(ms,10000);fire=fn;return 1;},clearTimeout(){cleared=true;}});
  const lookup=factory(async(_url,options)=>{signal=options.signal;if(!stalledBody)return new Promise(()=>{});
   return new Response(new ReadableStream({pull(){return new Promise(()=>{});}}),{headers:{'content-type':'application/json'}});
  });
  const pending=lookup(hash);await Promise.resolve();await Promise.resolve();fire();
  await assert.rejects(pending,/Testnet ledger unavailable/);assert.equal(signal.aborted,true);assert.equal(cleared,true);
 }
});
