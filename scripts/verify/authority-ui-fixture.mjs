import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { transform } from 'esbuild';
const databaseName = `alprax-auth-ui-${randomUUID()}`;
const module = await transform(await readFile(new URL('../../src/lib/auth/session-authority-store.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'esm' });
const html = `<!doctype html><meta charset="utf-8"><title>Alprax isolated authority test</title>
<h1>Alprax synthetic cross-tab test</h1><p>No application or real credentials loaded.</p>
<button id="seed">Seed synthetic session</button><button id="arm">Arm race</button><button id="race">Run race</button><button id="publish">Publish held lease</button><button id="logout">Invalidate authority</button><button id="read">Read authority</button><button id="close">Close store</button>
<pre id="result">Ready</pre><script type="module" src="/fixture.js"></script>`;
const script = `import {createSessionAuthorityStore} from '/store.js';
const store=createSessionAuthorityStore({databaseName:${JSON.stringify(databaseName)},indexedDB});
const channel=new BroadcastChannel(${JSON.stringify(databaseName)});let expected,lease;
const output=document.getElementById('result');const show=text=>{output.textContent=text;};
const session={ownerId:'synthetic-owner',sessionId:'synthetic-session',accessToken:'not-a-token',refreshToken:'not-a-refresh-token',assurance:'aal1'};
const run=async()=>{lease=await store.beginFrom(expected);show(lease?'Race: lease acquired':'Race: rejected');};
channel.onmessage=()=>{run().catch(()=>show('FAIL: race'));};
const action=(id,fn)=>document.getElementById(id).onclick=()=>fn().catch(()=>show('FAIL: '+id));
action('seed',async()=>{const l=await store.beginTransition();show('Seed: '+await store.publish(l,session));});
action('arm',async()=>{const r=await store.read();if(r.phase!=='ready')throw Error();expected={epoch:r.epoch,generation:r.generation,ownerId:r.session.ownerId,sessionId:r.session.sessionId};show('Armed generation '+r.generation);});
action('race',async()=>{channel.postMessage('race');await run();});
action('publish',async()=>{show('Publish: '+(lease?await store.publish(lease,{...session,assurance:'aal2'}):false));});
action('logout',async()=>{await store.invalidate();show('Invalidated');});
action('read',async()=>{const r=await store.read();show('Authority: '+r.phase+'; generation: '+r.generation+'; assurance: '+(r.session?.assurance??'none'));});
action('close',async()=>{store.close();channel.close();show('Closed');});`;
const server=createServer((req,res)=>{
  const content=req.url==='/'?html:req.url==='/fixture.js'?script:req.url==='/store.js'?module.code:null;
  res.writeHead(content===null?404:200,{'Content-Type':req.url==='/'?'text/html':'text/javascript','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'"});
  res.end(content??'Not found');
});
server.listen(8091,'127.0.0.1',()=>console.log('Synthetic authority fixture: http://127.0.0.1:8091/'));
