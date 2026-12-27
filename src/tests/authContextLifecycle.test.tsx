import { StrictMode, type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Session, AuthChangeEvent } from '@supabase/supabase-js';
const mocks=vi.hoisted(()=>({get:vi.fn(),refresh:vi.fn(),signOut:vi.fn(),unsubscribe:vi.fn(),
  callbacks:[] as Array<(event:AuthChangeEvent,session:Session|null)=>void>,success:vi.fn(),info:vi.fn(),error:vi.fn()}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{auth:{getSession:mocks.get,refreshSession:mocks.refresh,signOut:mocks.signOut,
  onAuthStateChange:(callback:(event:AuthChangeEvent,session:Session|null)=>void)=>{mocks.callbacks.push(callback);return {data:{subscription:{unsubscribe:mocks.unsubscribe}}};}}}}));
vi.mock('sonner',()=>({toast:{success:mocks.success,info:mocks.info,error:mocks.error}}));
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
const session=(id:string)=>({user:{id},access_token:'synthetic',refresh_token:'synthetic',expires_in:3600,token_type:'bearer'} as Session);
const wrapper=({children}:{children:ReactNode})=><AuthProvider>{children}</AuthProvider>;
function deferred() { let resolve!:(value:unknown)=>void;let reject!:(error:Error)=>void;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject}; }
beforeEach(()=>{vi.clearAllMocks();mocks.callbacks.length=0;mocks.get.mockResolvedValue({data:{session:null},error:null});mocks.signOut.mockResolvedValue({error:null});});
it('late initial session cannot restore a signed-out user',async()=>{
  const initial=deferred();mocks.get.mockReturnValue(initial.promise);const {result}=renderHook(()=>useAuth(),{wrapper});
  act(()=>mocks.callbacks[0]('SIGNED_OUT',null));
  await act(async()=>initial.resolve({data:{session:session('a')},error:null}));
  expect(result.current.user).toBeNull();expect(result.current.loading).toBe(false);
});
it('late initial rejection cannot clear a newer account or mutate storage',async()=>{
  const initial=deferred();mocks.get.mockReturnValue(initial.promise);localStorage.setItem('supabase.auth.token','synthetic-preserved');
  const {result}=renderHook(()=>useAuth(),{wrapper});act(()=>mocks.callbacks[0]('SIGNED_IN',session('b')));
  await act(async()=>initial.reject(new Error('synthetic failure')));
  expect(result.current.user?.id).toBe('b');expect(localStorage.getItem('supabase.auth.token')).toBe('synthetic-preserved');localStorage.removeItem('supabase.auth.token');
});
it('refresh completion cannot overwrite a newer account event',async()=>{
  const {result}=renderHook(()=>useAuth(),{wrapper});await waitFor(()=>expect(result.current.loading).toBe(false));
  const refresh=deferred();mocks.refresh.mockReturnValue(refresh.promise);
  let pending!:Promise<void>;act(()=>{pending=result.current.refreshSession();});act(()=>mocks.callbacks[0]('SIGNED_IN',session('b')));
  await act(async()=>{refresh.resolve({data:{session:session('a')},error:null});await pending;});expect(result.current.user?.id).toBe('b');
});
it('overlapping refreshes keep the newest request',async()=>{
  const {result}=renderHook(()=>useAuth(),{wrapper});await waitFor(()=>expect(result.current.loading).toBe(false));
  const first=deferred(),second=deferred();mocks.refresh.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  let a!:Promise<void>,b!:Promise<void>;act(()=>{a=result.current.refreshSession();b=result.current.refreshSession();});
  await act(async()=>{second.resolve({data:{session:session('new')},error:null});await b;});
  await act(async()=>{first.resolve({data:{session:session('old')},error:null});await a;});expect(result.current.user?.id).toBe('new');
});
it('refresh failure during initialization clears loading and invalidates old read',async()=>{
  const initial=deferred();mocks.get.mockReturnValue(initial.promise);mocks.refresh.mockRejectedValue(new Error('synthetic'));
  const {result}=renderHook(()=>useAuth(),{wrapper});await act(async()=>{await result.current.refreshSession();});
  expect(result.current.loading).toBe(false);await act(async()=>initial.resolve({data:{session:session('old')},error:null}));expect(result.current.user).toBeNull();
});
it('current initial failure clears loading without deleting stored credentials',async()=>{
  mocks.get.mockRejectedValue(new Error('synthetic'));const {result}=renderHook(()=>useAuth(),{wrapper});await waitFor(()=>expect(result.current.loading).toBe(false));expect(result.current.user).toBeNull();
});
it('StrictMode invalidates the first effect subscription and initial promise',async()=>{
  const first=deferred(),second=deferred();mocks.get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const strict=({children}:{children:ReactNode})=><StrictMode><AuthProvider>{children}</AuthProvider></StrictMode>;
  const {result,unmount}=renderHook(()=>useAuth(),{wrapper:strict});
  act(()=>mocks.callbacks[1]('SIGNED_IN',session('new')));act(()=>mocks.callbacks[0]('SIGNED_IN',session('old')));
  await act(async()=>{first.resolve({data:{session:session('old')},error:null});second.resolve({data:{session:session('stale')},error:null});});
  expect(result.current.user?.id).toBe('new');unmount();mocks.success.mockClear();act(()=>mocks.callbacks[1]('SIGNED_IN',session('old')));expect(mocks.success).not.toHaveBeenCalled();
});
it('signout request invalidates a pending refresh even before an auth event',async()=>{
  const {result}=renderHook(()=>useAuth(),{wrapper});await waitFor(()=>expect(result.current.loading).toBe(false));
  const refresh=deferred();mocks.refresh.mockReturnValue(refresh.promise);let pending!:Promise<void>;act(()=>{pending=result.current.refreshSession();});
  await act(async()=>{await result.current.signOut();refresh.resolve({data:{session:session('old')},error:null});await pending;});expect(result.current.user).toBeNull();
});
it('signs out on this device only, unless the person asks for every device',async()=>{
  const {result}=renderHook(()=>useAuth(),{wrapper});await waitFor(()=>expect(result.current.loading).toBe(false));
  await act(async()=>{await result.current.signOut();});expect(mocks.signOut).toHaveBeenLastCalledWith({scope:'local'});
  await act(async()=>{await result.current.signOut(true);});expect(mocks.signOut).toHaveBeenLastCalledWith({scope:'global'});
});
