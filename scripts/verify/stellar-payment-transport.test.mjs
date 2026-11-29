import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const code=ts.transpileModule(await readFile(new URL('../../src/services/stellar/payment-transport.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function load(globals={}){const exports={};vm.runInNewContext(code,{exports,URL,AbortController,TextEncoder,TextDecoder,setTimeout,clearTimeout,...globals});return exports.createPaymentTransport;}
const config={reserveUrl:'https://api.alprax.example/reserve',recoverUrl:'https://api.alprax.example/recover'};
const operation={kind:'reserve',envelope:'fixture',review:{source:'source',destination:'destination',amount:'1',maxFeeStroops:'100'}};
const context=()=>({token:'fixture-token',signal:new AbortController().signal,assertCurrent(){}});
const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
test('fixed configured endpoints, exact fields and safe fetch options, no caller authority',async()=>{
 const calls=[];const options={...config};const run=load()(options,async(url,init)=>{calls.push({url,init});return json({kind:'recovery-required'});});options.reserveUrl='https://evil.example';
 await run({...operation,owner:'forbidden',url:'https://evil.example'},context());await run({kind:'recover',source:'source',attemptId:'id'},context());
 assert.equal(calls[0].url,config.reserveUrl);assert.equal(calls[1].url,config.recoverUrl);
 assert.deepEqual(JSON.parse(calls[0].init.body),{envelope:'fixture',...operation.review});assert.deepEqual(JSON.parse(calls[1].init.body),{source:'source',attemptId:'id'});
 for(const {init} of calls){assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.cache,'no-store');assert.equal(init.method,'POST');assert.equal(init.headers.Authorization,'Bearer fixture-token');}
});
test('unsafe endpoint configuration and invalid/pre-aborted context cause no fetch',async()=>{
 for(const reserveUrl of ['http://api.alprax.example/reserve','https://user:pass@api.alprax.example/reserve',config.reserveUrl+'?x=1',config.reserveUrl+'#x','https://other.example/reserve',config.recoverUrl])assert.throws(()=>load()({...config,reserveUrl}));
 let calls=0;const run=load()(config,async()=>{calls++;return json({});});const c=context();const controller=new AbortController();controller.abort();
 for(const args of [[operation,{...c,signal:controller.signal}],[operation,{...c,token:'x y'}],[{...operation,envelope:'x'.repeat(4097)},c],[null,c],[operation,{...c,assertCurrent(){throw Error('private');}}]])await assert.rejects(run(...args),/^Error: Payment response unavailable; recovery required$/);
 assert.equal(calls,0);
});
test('bad status, media, oversized or invalid response fails once without raw error leaks',async()=>{
 for(const make of [()=>new Response('secret',{status:503}),()=>new Response('{}'),()=>json('x'.repeat(32768)),()=>new Response('{bad',{headers:{'Content-Type':'application/json'}}),()=>{throw Error('secret');}]){let calls=0;const run=load()(config,async()=>{calls++;return make();});await assert.rejects(run(operation,context()),/^Error: Payment response unavailable; recovery required$/);assert.equal(calls,1);}
});
test('abort stops ignored-fetch wait and cancels late body without retry',async()=>{
 let finish,calls=0,cancelled=0;const controller=new AbortController();const run=load()(config,()=>{calls++;return new Promise(resolve=>finish=resolve);});const pending=run(operation,{...context(),signal:controller.signal});controller.abort();await assert.rejects(pending,/recovery required/);
 finish(new Response(new ReadableStream({cancel(){cancelled++;}}),{headers:{'Content-Type':'application/json'}}));await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);assert.equal(cancelled,1);
});
test('deadline covers stalled response body and cancels stream',async()=>{
 let fire,cancelled=0;const run=load({setTimeout(fn){fire=fn;return 1;},clearTimeout(){}})(config,async()=>new Response(new ReadableStream({cancel(){cancelled++;}}),{headers:{'Content-Type':'application/json'}}));const pending=run(operation,context());await new Promise(resolve=>setImmediate(resolve));fire();await assert.rejects(pending,/recovery required/);assert.equal(cancelled,1);
});
test('changed session suppresses response after fetch',async()=>{
 let stale=false;const run=load()(config,async()=>{stale=true;return json({kind:'reserved'});});await assert.rejects(run(operation,{...context(),assertCurrent(){if(stale)throw Error('private');}}),/^Error: Payment response unavailable; recovery required$/);
});
