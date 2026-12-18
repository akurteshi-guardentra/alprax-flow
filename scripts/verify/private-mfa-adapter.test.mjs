import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateSdkUpgradeDependencies } from '../../src/lib/auth/private-mfa-sdk.ts';
import { GoTrueClient } from '@supabase/auth-js';
import { createPrivateMfaFetch } from '../../src/lib/auth/private-mfa-fetch.ts';
import { createIsolatedUpgradeLifecycle } from '../../src/lib/auth/auth-transition.ts';

const origin = () => ({ ownerId:'owner-a', sessionId:'session-a', accessToken:'synthetic-access', refreshToken:'synthetic-refresh', assurance:'aal1' });
const deferred = () => { let resolve; const promise=new Promise(r=>{resolve=r;}); return {promise,resolve}; };
function fixture(overrides={}) {
  const calls=[]; const options=[];
  const sdk={
    initialize:async()=>{calls.push('initialize');},
    stopAutoRefresh:async()=>{calls.push('stop');},
    setSession:async()=>{calls.push('set');return {data:{session:origin()},error:null};},
    mfa:{challenge:async()=>{calls.push('challenge');return {data:{id:'challenge-a'},error:null};},verify:async()=>{calls.push('verify');return {data:{...origin(),assurance:'aal2'},error:null};}},
    ...overrides,
  };
  const dependencies=createPrivateSdkUpgradeDependencies({createSdk:config=>{options.push(config);return sdk;},verifySession:async raw=>raw});
  return {calls,options,sdk,dependencies,client:dependencies.createClient(origin())};
}
test('private options, one initialization and one challenge',async()=>{
  const f=fixture(); await Promise.all([f.client.initialize(),f.client.initialize()]);
  assert.deepEqual(f.calls,['initialize','stop','set']);
  assert.equal(f.options[0].persistSession,false); assert.equal(f.options[0].autoRefreshToken,false); assert.equal(f.options[0].detectSessionInUrl,false);
  assert.match(f.options[0].storageKey,/^alprax-private-mfa-/); assert.ok(Object.isFrozen(f.options[0]));
  const raw=await f.client.verifyChallenge('factor-a','123456'); assert.equal(raw.assurance,'aal2');
  await assert.rejects(f.client.verifyChallenge('factor-a','123456'),/unavailable/);
  assert.equal(f.calls.filter(x=>x==='verify').length,1);
});
test('rejects shared SDK reuse',async()=>{const f=fixture(); assert.throws(()=>f.dependencies.createClient(origin()),/unavailable/); f.client.dispose();});
test('rejects owner mismatch before MFA',async()=>{
  const f=fixture({setSession:async()=>({data:{session:{...origin(),ownerId:'owner-b'}},error:null})});
  await assert.rejects(f.client.initialize(),/unavailable/); await assert.rejects(f.client.verifyChallenge('factor','code'),/unavailable/);
  assert.ok(!f.calls.includes('challenge'));
});
test('rejects session mismatch before MFA',async()=>{
  const f=fixture({setSession:async()=>({data:{session:{...origin(),sessionId:'session-b'}},error:null})});
  await assert.rejects(f.client.initialize(),/unavailable/);
});
test('dispose during initialize prevents credential installation',async()=>{
  const gate=deferred(); const f=fixture({initialize:()=>gate.promise}); const pending=f.client.initialize();
  f.client.dispose(); gate.resolve(); await assert.rejects(pending,/unavailable/);
  assert.ok(!f.calls.includes('set')); await assert.rejects(f.client.initialize(),/unavailable/);
});
test('dispose during challenge prevents verify',async()=>{
  const gate=deferred(); let verified=0;
  const f=fixture({mfa:{challenge:()=>gate.promise,verify:async()=>{verified++;return {data:origin(),error:null};}}});
  await f.client.initialize(); const pending=f.client.verifyChallenge('factor','code'); f.client.dispose();
  gate.resolve({data:{id:'challenge'},error:null}); await assert.rejects(pending,/unavailable/); assert.equal(verified,0);
});
test('SDK initialization failure still stops refresh and revokes operation',async()=>{
  const f=fixture({initialize:async()=>{throw Error('synthetic backend secret');}});
  await assert.rejects(f.client.initialize(),e=>e.message==='Private authentication operation unavailable');
  assert.ok(f.calls.includes('stop')); assert.ok(!f.calls.includes('set'));
});
test('descriptor validation does not execute session accessors',async()=>{
  const f=fixture(); let reads=0; const raw=origin(); Object.defineProperty(raw,'ownerId',{get(){reads++;return 'owner-a';}});
  await assert.rejects(f.dependencies.verifyResult(raw),/unavailable/); assert.equal(reads,0); f.client.dispose();
});

test('dispose during credential installation rejects late completion',async()=>{
  const gate=deferred(), entered=deferred();
  const f=fixture({setSession:()=>{entered.resolve();return gate.promise;}});
  const pending=f.client.initialize(); await entered.promise; f.client.dispose();
  gate.resolve({data:{session:origin()},error:null});
  await assert.rejects(pending,/unavailable/);
  await assert.rejects(f.client.verifyChallenge('factor','code'),/unavailable/);
  assert.ok(!f.calls.includes('challenge'));
});

test('dispose during MFA verification rejects the late upgraded result',async()=>{
  const gate=deferred(), entered=deferred();
  const f=fixture({mfa:{challenge:async()=>({data:{id:'challenge'},error:null}),verify:()=>{entered.resolve();return gate.promise;}}});
  await f.client.initialize(); const pending=f.client.verifyChallenge('factor','code');
  await entered.promise; f.client.dispose();
  gate.resolve({data:{...origin(),assurance:'aal2'},error:null});
  await assert.rejects(pending,/unavailable/);
});

test('challenge accessor is not invoked and invalid challenge revokes operation',async()=>{
  let reads=0, verifies=0;
  const data=Object.defineProperty({},'id',{get(){reads++;return 'challenge';}});
  const f=fixture({mfa:{challenge:async()=>({data,error:null}),verify:async()=>{verifies++;return {data:origin(),error:null};}}});
  await f.client.initialize(); await assert.rejects(f.client.verifyChallenge('factor','code'),/unavailable/);
  assert.equal(reads,0); assert.equal(verifies,0);
  await assert.rejects(f.client.initialize(),/unavailable/);
});

test('installed SDK completes private challenge with only synthetic transport', { timeout:3000 }, async()=>{
  const expiry=Math.floor(Date.now()/1000)+3600;
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const session=aal=>({access_token:`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:'owner-a',session_id:'session-a',aal,exp:expiry})}.c3ludGhldGlj`,refresh_token:`fixture-${aal}`,expires_at:expiry,expires_in:3600,token_type:'bearer',user:{id:'owner-a',aud:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}});
  const before=session('aal1'), after=session('aal2'); const calls=[]; let sdk; let outside=0;
  const originalFetch=globalThis.fetch; globalThis.fetch=async()=>{outside++;throw Error('Network forbidden');};
  const verified=raw=>{assert.ok(raw.access_token===before.access_token||raw.access_token===after.access_token);return {...origin(),accessToken:raw.access_token,refreshToken:raw.refresh_token,assurance:raw.access_token===after.access_token?'aal2':'aal1'};};
  let client;
  try {
    const dependencies=createPrivateSdkUpgradeDependencies({verifySession:async raw=>verified(raw),createSdk:options=>{
      sdk=new GoTrueClient({...options,url:'https://adapter-fixture.invalid/auth/v1',fetch:createPrivateMfaFetch('https://adapter-fixture.invalid/auth/v1',async(input,init)=>{
        assert.equal(init.redirect,'error');
        const url=new URL(String(input)); assert.equal(url.origin,'https://adapter-fixture.invalid');
        assert.equal(new Headers(init?.headers).get('Authorization'),`Bearer ${before.access_token}`);
        const route=`${init?.method??'GET'} ${url.pathname}`; calls.push(route);
        let data;
        if(route==='GET /auth/v1/user')data=before.user;
        else if(route==='POST /auth/v1/factors/factor/challenge')data={id:'challenge-a',type:'totp',expires_at:expiry};
        else if(route==='POST /auth/v1/factors/factor/verify'){assert.deepEqual(JSON.parse(init.body),{challenge_id:'challenge-a',code:'123456'});data=after;}
        else throw Error('Unexpected synthetic route');
        return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
      })}); return sdk;
    }});
    client=dependencies.createClient(verified(before)); await client.initialize();
    const result=await dependencies.verifyResult(await client.verifyChallenge('factor','123456'));
    assert.equal(result.assurance,'aal2'); assert.equal(result.ownerId,'owner-a');
    assert.deepEqual(calls,['GET /auth/v1/user','POST /auth/v1/factors/factor/challenge','POST /auth/v1/factors/factor/verify']);
    assert.equal(outside,0);
  } finally {client?.dispose();await sdk?.stopAutoRefresh();globalThis.fetch=originalFetch;}
});

test('adapter and lifecycle adopt only a verified same-session AAL2 result',async()=>{
  for (const result of [{...origin(),assurance:'aal2'},origin(),{...origin(),ownerId:'other',assurance:'aal2'},{...origin(),sessionId:'other',assurance:'aal2'}]) {
    const f=fixture({mfa:{challenge:async()=>({data:{id:'challenge'},error:null}),verify:async()=>({data:result,error:null})}});
    // The fixture owns its already-created client; the lifecycle receives it once.
    const lifecycle=createIsolatedUpgradeLifecycle({...f.dependencies,createClient:()=>f.client});
    lifecycle.replaceVerifiedOrigin(origin());
    const accepted=await lifecycle.acquire().upgrade('factor','123456');
    assert.equal(accepted,result.assurance==='aal2'&&result.ownerId==='owner-a'&&result.sessionId==='session-a');
    assert.equal(lifecycle.getSnapshot().assurance,accepted?'aal2':'aal1');
    lifecycle.dispose();
  }
});

test('adapter and lifecycle reject late verification after same-owner ABA',async()=>{
  const gate=deferred(),entered=deferred();
  const f=fixture({mfa:{challenge:async()=>({data:{id:'challenge'},error:null}),verify:()=>{entered.resolve();return gate.promise;}}});
  const lifecycle=createIsolatedUpgradeLifecycle({...f.dependencies,createClient:()=>f.client});
  lifecycle.replaceVerifiedOrigin(origin()); const pending=lifecycle.acquire().upgrade('factor','123456');
  await entered.promise; lifecycle.replaceVerifiedOrigin(null); lifecycle.replaceVerifiedOrigin(origin());
  gate.resolve({data:{...origin(),assurance:'aal2'},error:null});
  assert.equal(await pending,false); assert.equal(lifecycle.getSnapshot().assurance,'aal1');
  lifecycle.dispose();
});

test('installed SDK refreshes expired credentials on demand despite disabled auto refresh',{timeout:3000},async()=>{
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const token=expiry=>`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:'owner-a',session_id:'session-a',aal:'aal1',exp:expiry})}.c3ludGhldGlj`;
  const expired=token(Math.floor(Date.now()/1000)-3600),fresh=token(Math.floor(Date.now()/1000)+3600);
  const routes=[];let sdk,client,outside=0;
  const savedFetch=globalThis.fetch;globalThis.fetch=async()=>{outside++;throw Error('Network forbidden');};
  try {
    const dependencies=createPrivateSdkUpgradeDependencies({
      verifySession:async raw=>{assert.equal(raw.access_token,fresh);return {...origin(),accessToken:fresh,refreshToken:raw.refresh_token};},
      createSdk:options=>(sdk=new GoTrueClient({...options,url:'https://adapter-fixture.invalid/auth/v1',fetch:async(input,init)=>{
        const url=new URL(String(input));assert.equal(url.origin,'https://adapter-fixture.invalid');
        assert.equal(url.pathname,'/auth/v1/token');assert.equal(url.searchParams.get('grant_type'),'refresh_token');
        assert.equal(init.method,'POST');assert.equal(JSON.parse(init.body).refresh_token,'synthetic-refresh');routes.push(url.pathname);
        return new Response(JSON.stringify({access_token:fresh,refresh_token:'rotated-fixture',expires_in:3600,token_type:'bearer',user:{id:'owner-a',aud:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}}),{status:200,headers:{'Content-Type':'application/json'}});
      }}))
    });
    client=dependencies.createClient({...origin(),accessToken:expired});await client.initialize();
    assert.deepEqual(routes,['/auth/v1/token']);assert.equal(outside,0);
  } finally {client?.dispose();await sdk?.stopAutoRefresh();globalThis.fetch=savedFetch;}
});
