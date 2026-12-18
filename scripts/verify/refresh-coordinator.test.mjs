import test from 'node:test';
import assert from 'node:assert/strict';
import { createRefreshCoordinator } from '../../src/lib/auth/refresh-coordinator.ts';
const session={ownerId:'a',sessionId:'s',accessToken:'synthetic',refreshToken:'synthetic',assurance:'aal1'};
function fixture(){
  let record={epoch:'e',generation:1,phase:'ready',session};
  const store={read:async()=>structuredClone(record),beginFrom:async expected=>{
    if(record.phase!=='ready'||record.generation!==expected.generation)return null;
    record={...record,generation:record.generation+1,phase:'pending',session:null};return {epoch:'e',generation:record.generation,nonce:'n'};
  },publish:async(lease,result)=>{if(record.phase!=='pending'||record.generation!==lease.generation)return false;record={...record,phase:'ready',session:result};return true;}};
  return {store,read:()=>record,logout:()=>{record={...record,generation:record.generation+1,phase:'empty',session:null};}};
}
test('two coordinators consume one credential once',async()=>{
  const f=fixture();let calls=0;const refresh=async()=>{calls++;return session;};
  const a=createRefreshCoordinator(f.store,refresh,async x=>x),b=createRefreshCoordinator(f.store,refresh,async x=>x);
  const results=await Promise.all([a.refresh(),b.refresh()]);assert.equal(calls,1);assert.equal(results.filter(Boolean).length,1);
});
test('logout prevents late refresh adoption',async()=>{
  const f=fixture();let release,entered;const start=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
  const a=createRefreshCoordinator(f.store,async()=>{entered();return wait;},async x=>x);
  const pending=a.refresh();await start;f.logout();release(session);assert.equal(await pending,false);assert.equal(f.read().phase,'empty');
});
test('ambiguous refresh fails closed and does not retry credential',async()=>{
  const f=fixture();let calls=0;const a=createRefreshCoordinator(f.store,async()=>{calls++;throw Error('network');},async x=>x);
  assert.equal(await a.refresh(),false);assert.equal(await a.refresh(),false);assert.equal(calls,1);assert.equal(f.read().phase,'pending');
});
test('refresh cannot upgrade assurance or change identity',async()=>{
  for(const result of [{...session,assurance:'aal2'},{...session,ownerId:'b'},{...session,sessionId:'other'}]){
    const f=fixture();const a=createRefreshCoordinator(f.store,async()=>result,async x=>x);
    assert.equal(await a.refresh(),false);assert.equal(f.read().phase,'pending');
  }
});
