import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { waitForRemoval } from './container-cleanup.mjs';

// Local, disposable, offline only. No database URLs, image pulls or hosted credentials.
const image='postgres@sha256:54e0dd8e8cddcdbb9156c2486eed5a43eccb7214d7c6828097d41ce049fb3984';
const desktop='C:/Program Files/Docker/Docker/resources/bin/docker.exe';
const docker=process.platform==='win32'&&existsSync(desktop)?desktop:'docker';
const runId=randomUUID(),label='alprax.stellar-contract-run';
let container,creationAttempted=false;
function command(args,input=''){
 return new Promise((resolve,reject)=>{
  const child=spawn(docker,args,{shell:false,windowsHide:true,stdio:'pipe'});
  let out='',err='';const timer=setTimeout(()=>child.kill(),45000);
  child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>err+=x);
  child.on('error',e=>{clearTimeout(timer);reject(e);});
  child.on('close',code=>{clearTimeout(timer);code===0?resolve(out.trim()):reject(new Error(`Docker ${code}: ${err.trim()}`));});
  child.stdin.on('error',()=>{});child.stdin.end(input);
 });
}
const sql=(query,app='alprax_stellar_check')=>command(['exec','-i','-e',`PGAPPNAME=${app}`,container,
 'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],query);
async function until(check,message){
 const deadline=Date.now()+15000;
 do{if(await check())return;await new Promise(r=>setTimeout(r,100));}while(Date.now()<deadline);
 throw new Error(message);
}
// Hold an explicit transaction until the observer has proved a competing lock wait.
function hold(query){
 return new Promise((resolve,reject)=>{
  const child=spawn(docker,['exec','-i','-e','PGAPPNAME=alprax_stellar_holder',container,
   'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{shell:false,windowsHide:true,stdio:'pipe'});
  let out='',err='',ready=false,finish;const done=new Promise(r=>finish=r);
  const timer=setTimeout(()=>child.kill(),45000);
  child.stdout.on('data',x=>{out+=x;if(!ready&&out.includes('HOLD_READY')){ready=true;resolve({release:async(action='COMMIT')=>{
   assert.ok(['COMMIT','ROLLBACK'].includes(action));child.stdin.end(`${action};\n`);const result=await done;if(result.error)throw result.error;
  }});}});
  child.stderr.on('data',x=>err+=x);child.stdin.on('error',()=>{});
  child.on('error',e=>{clearTimeout(timer);finish({error:e});reject(e);});
  child.on('close',code=>{clearTimeout(timer);const error=code===0?null:new Error(`Held SQL ${code}: ${err}`);finish({error});if(!ready)reject(error??new Error('No hold marker'));});
  child.stdin.write(`BEGIN; ${query}\nSELECT 'HOLD_READY';\n`);
 });
}
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const network='Test SDF Network ; September 2015',source='G'+'A'.repeat(55),destination='G'+'B'.repeat(55),hash='ab'.repeat(32);
const reserve=`SELECT attempt_id||':'||newly_reserved FROM stellar_attempt_contract.reserve_attempt('${owner}','${network}','${source}','${destination}','${hash}',10000001,100,12,1796000000);`;
const asBackend=q=>`SET ROLE stellar_contract_backend; ${q}`;
const confirm=(id,state='confirmed',ledger=42)=>`SET ROLE stellar_contract_confirmer; SELECT state||':'||ledger FROM stellar_attempt_contract.confirm_attempt('${owner}','${id}','${network}','${source}','${hash}','${state}',${ledger});`;
const reset=()=>sql(`TRUNCATE stellar_attempt_contract.attempts,stellar_attempt_contract.wallet_mappings; INSERT INTO stellar_attempt_contract.wallet_mappings VALUES('${network}','${source}','${owner}');`);
async function competing(holderQuery,waiterQuery,action='COMMIT'){
 const held=await hold(holderQuery);let pending;
 try{
  // Attach rejection handler immediately; assertions inspect it after holder release.
  pending=sql(waiterQuery,'alprax_stellar_waiter').then(value=>({value}),error=>({error}));
  await until(async()=>await sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='alprax_stellar_waiter' AND wait_event_type='Lock'")==='1','Competing query did not wait on a database lock');
 }finally{await held.release(action);}
 return pending;
}
try{
 const context=await command(['context','show']);
 const endpoint=JSON.parse(await command(['context','inspect',context,'--format','{{json .Endpoints.docker.Host}}']));
 const local=host=>typeof host==='string'&&(process.platform==='win32'?['npipe:////./pipe/dockerDesktopLinuxEngine','npipe:////./pipe/docker_engine'].includes(host):host.startsWith('unix:///'));
 assert.ok(local(endpoint));if(process.env.DOCKER_HOST)assert.ok(local(process.env.DOCKER_HOST));
 creationAttempted=true;
 container=await command(['run','-d','--rm','--pull=never','--network','none','--name',`alprax-stellar-${runId}`,
  '--label',`${label}=${runId}`,'--memory','512m','--cpus','1','--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=256m',
  '-e','POSTGRES_HOST_AUTH_METHOD=trust',image,'-c','statement_timeout=30000','-c','lock_timeout=15000','-c','idle_in_transaction_session_timeout=45000']);
 assert.match(container,/^[a-f0-9]{64}$/);
 await until(async()=>{try{await command(['exec',container,'pg_isready','-U','postgres']);return true;}catch{return false;}},'PostgreSQL startup failed');
 const config=JSON.parse(await command(['inspect',container]))[0];
 assert.equal(config.Config.Labels[label],runId);assert.equal(config.HostConfig.NetworkMode,'none');
 assert.equal(Object.keys(config.HostConfig.PortBindings||{}).length,0);assert.equal(config.Mounts.some(m=>['bind','volume'].includes(m.Type)),false);
 assert.match(await sql('SHOW server_version'),/^15\.19(?:\s|$)/);
 await sql(await readFile(new URL('./fixtures/stellar-attempt-contract.sql',import.meta.url),'utf8'));
 await reset();
 const replay=await competing(asBackend(reserve),asBackend(reserve));assert.ifError(replay.error);assert.match(replay.value,/:false$/);
 const id=replay.value.split(':')[0];assert.equal(await sql('SELECT count(*) FROM stellar_attempt_contract.attempts'),'1');
 const identical=await competing(confirm(id),confirm(id));assert.ifError(identical.error);assert.equal(identical.value,'confirmed:42');
 await reset();const next=(await sql(asBackend(reserve))).split(':')[0];
 const conflict=await competing(confirm(next),confirm(next,'failed'));assert.match(conflict.error?.message??'',/Terminal evidence conflict/);
 assert.equal(await sql("SELECT state||':'||ledger FROM stellar_attempt_contract.attempts"),'confirmed:42');
 await reset();const rollbackId=(await sql(asBackend(reserve))).split(':')[0];
 const rolled=await competing(confirm(rollbackId),confirm(rollbackId,'failed',43),'ROLLBACK');assert.ifError(rolled.error);assert.equal(rolled.value,'failed:43');
 assert.equal(await sql("SELECT state||':'||ledger FROM stellar_attempt_contract.attempts"),'failed:43');
 await reset();const mapped=(await sql(asBackend(reserve))).split(':')[0];
 const reassignment=await competing(`UPDATE stellar_attempt_contract.wallet_mappings SET owner_id='${other}';`,confirm(mapped));
 assert.match(reassignment.error?.message??'',/Owned wallet unavailable/);
 assert.equal(await sql("SELECT state FROM stellar_attempt_contract.attempts"),'reserved');
 console.log('PASS PostgreSQL15.19: reservation contention, identical/conflicting confirmations, rollback, mapping reassignment; no live ledger or browser acceptance');
}finally{
 if(creationAttempted){
  const ids=(await command(['ps','-aq','--no-trunc','--filter',`label=${label}=${runId}`])).split(/\s+/).filter(Boolean);
  for(const id of ids){assert.match(id,/^[a-f0-9]{64}$/);const owned=JSON.parse(await command(['inspect',id]))[0];assert.equal(owned.Config.Labels[label],runId);await command(['stop','--time','2',id]);}
  assert.equal(await waitForRemoval(() => command(['ps','-aq','--filter',`label=${label}=${runId}`])),'');
  console.log('Removed owned disposable Stellar containers; image retained');
 }
}
