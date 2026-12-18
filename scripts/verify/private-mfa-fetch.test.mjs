import test from 'node:test';
import assert from 'node:assert/strict';
import { GoTrueClient } from '@supabase/auth-js';
import { createPrivateMfaFetch } from '../../src/lib/auth/private-mfa-fetch.ts';
const base='https://fixture.invalid/auth/v1';
test('Request and URL inputs obey the same method boundary',async()=>{
  let calls=0;const fetch=createPrivateMfaFetch(base,async()=>{calls++;return new Response('{}');});
  assert.equal((await fetch(new URL(base+'/user'))).status,200);
  assert.equal((await fetch(new Request(base+'/factors/a/verify',{method:'POST'}))).status,200);
  assert.equal((await fetch(new Request(base+'/user',{method:'POST'}))).status,403);
  assert.equal((await fetch(new Request(base+'/factors/a/verify',{method:'POST'}),{method:'DELETE'})).status,403);
  assert.equal(calls,2);
});
test('only user reads and MFA challenge/verify reach transport; redirects forbidden',async()=>{
  const calls=[]; const fetch=createPrivateMfaFetch(base,async(input,init)=>{calls.push([input,init]);return new Response('{}');});
  for(const [path,method] of [['/user','GET'],['/factors/factor-a/challenge','POST'],['/factors/factor-a/verify','POST']]) {
    assert.equal((await fetch(base+path,{method,redirect:'follow'})).status,200);
  }
  assert.equal(calls.length,3);assert.ok(calls.every(([,init])=>init.redirect==='error'));
});
test('refresh, foreign origins and other auth mutations never reach transport',async()=>{
  let calls=0;const fetch=createPrivateMfaFetch(base,async()=>{calls++;return new Response('{}');});
  for(const url of [base+'/token?grant_type=refresh_token',base+'/logout',base+'/user',base+'/factors/factor-a/verify?extra=1','https://other.invalid/auth/v1/user',base+'/factors/../token']) {
    assert.equal((await fetch(url,{method:'POST'})).status,403);
  }
  assert.equal(calls,0);
});
test('installed SDK expired session fails terminally without refresh transport',{timeout:3000},async()=>{
  let calls=0; const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const token=`${encode({alg:'HS256'})}.${encode({sub:'fixture',exp:1})}.fixture`;
  const sdk=new GoTrueClient({url:base,storageKey:'alprax-test-no-refresh',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,
    fetch:createPrivateMfaFetch(base,async()=>{calls++;throw Error('Unexpected transport');})});
  try {
    await sdk.initialize();await sdk.stopAutoRefresh();
    const result=await sdk.setSession({access_token:token,refresh_token:'synthetic'});
    assert.ok(result.error);assert.equal(result.data.session,null);assert.equal(calls,0);
  } finally {await sdk.stopAutoRefresh();}
});
