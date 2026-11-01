import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), single: vi.fn(), eq: vi.fn(), remove: vi.fn(),
  info: vi.fn(), error: vi.fn(), callbacks: [] as Array<(payload: {new: unknown}) => void>,
  authCallback: undefined as (() => void) | undefined, unsubscribe: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: {getUser:mocks.getUser,onAuthStateChange:(callback:()=>void)=>{mocks.authCallback=callback;return {data:{subscription:{unsubscribe:mocks.unsubscribe}}};}},
  from:()=>({select:()=>({eq:(...args:unknown[])=>{mocks.eq(...args);return {eq:(...more:unknown[])=>{mocks.eq(...more);return {single:mocks.single};}};}})}),
  channel:()=>({on:(_event:unknown,_filter:unknown,callback:(payload:{new:unknown})=>void)=>{mocks.callbacks.push(callback);return {subscribe:()=>({fixture:true})};}}),
  removeChannel:mocks.remove,
} }));
vi.mock('sonner',()=>({toast:{info:mocks.info,error:mocks.error}}));
import { useRealTimePaymentStatus } from '@/hooks/useRealTimePaymentStatus';
const owner='11111111-1111-4111-8111-111111111111';
const order='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const row={id:order,user_id:owner,status:'pending',amount:1050,currency:'usd',updated_at:'2026-11-01T10:00:00Z'};
beforeEach(()=>{
  vi.clearAllMocks();mocks.callbacks.length=0;mocks.authCallback=undefined;
  mocks.getUser.mockResolvedValue({data:{user:{id:owner}},error:null});
  mocks.single.mockResolvedValue({data:row,error:null});
});
async function ready() {
  const hook=renderHook(()=>useRealTimePaymentStatus(order));
  await waitFor(()=>expect(hook.result.current.paymentStatus?.status).toBe('pending'));
  return hook;
}
it('queries only the verified owner and converts validated USD cents',async()=>{
  const {result}=await ready();expect(mocks.eq).toHaveBeenCalledWith('user_id',owner);
  expect(result.current.paymentStatus?.amount).toBe(10.5);
});
it.each([{id:other},{user_id:other},{status:'constructor'},{amount:'1050'},{amount:-1},{currency:'jpy'},{updated_at:'invalid'},{updated_at:'2026-11-31T10:00:00Z'},{updated_at:'2026-11-01T10:01:00.1230000001Z'}])('ignores invalid realtime evidence %#',async patch=>{
  const {result}=await ready();const previous=result.current.paymentStatus;
  act(()=>mocks.callbacks[0]({new:{...row,updated_at:'2026-11-01T10:01:00Z',...patch}}));
  expect(result.current.paymentStatus).toEqual(previous);expect(mocks.info).not.toHaveBeenCalled();
});
it('maps paid without settlement claim and deduplicates repeated status notifications',async()=>{
  const {result}=await ready();act(()=>mocks.callbacks[0]({new:{...row,status:'paid',updated_at:'2026-11-01T10:01:00Z'}}));
  expect(result.current.paymentStatus?.status).toBe('completed');
  expect(mocks.info).toHaveBeenCalledWith('Payment recorded. Funding settlement still needs verification.');
  act(()=>mocks.callbacks[0]({new:{...row,status:'paid',updated_at:'2026-11-01T10:02:00Z'}}));
  expect(mocks.info).toHaveBeenCalledTimes(1);
});
it('late initial query cannot replace newer realtime status',async()=>{
  let resolve!: (value:unknown)=>void;mocks.single.mockReturnValue(new Promise(done=>{resolve=done;}));
  const {result}=renderHook(()=>useRealTimePaymentStatus(order));
  await waitFor(()=>expect(mocks.callbacks).toHaveLength(1));
  act(()=>mocks.callbacks[0]({new:{...row,status:'processing',updated_at:'2026-11-01T10:01:00Z'}}));
  await act(async()=>resolve({data:row,error:null}));
  expect(result.current.paymentStatus?.status).toBe('processing');expect(result.current.isLoading).toBe(false);
});
it('clearing order invalidates old callbacks and clears state',async()=>{
  const {result,rerender}=renderHook(({id}:{id:string|undefined})=>useRealTimePaymentStatus(id),{initialProps:{id:order as string|undefined}});
  await waitFor(()=>expect(result.current.paymentStatus).not.toBeNull());
  rerender({id:undefined});act(()=>mocks.callbacks[0]({new:{...row,status:'paid',updated_at:'2026-11-01T10:01:00Z'}}));
  expect(result.current.paymentStatus).toBeNull();expect(result.current.isLoading).toBe(false);expect(mocks.info).not.toHaveBeenCalled();
});
it('logout invalidates old callbacks before the next authentication resolves',async()=>{
  const {result}=await ready();mocks.getUser.mockResolvedValue({data:{user:null},error:null});
  await act(async()=>{mocks.authCallback?.();mocks.callbacks[0]({new:{...row,status:'paid',updated_at:'2026-11-01T10:01:00Z'}});});
  expect(result.current.paymentStatus).toBeNull();expect(mocks.info).not.toHaveBeenCalled();
});
it('unmount unsubscribes and ignores late realtime events',async()=>{
  const {unmount}=await ready();unmount();
  act(()=>mocks.callbacks[0]({new:{...row,status:'paid',updated_at:'2026-11-01T10:01:00Z'}}));
  expect(mocks.remove).toHaveBeenCalled();expect(mocks.unsubscribe).toHaveBeenCalled();expect(mocks.info).not.toHaveBeenCalled();
});

it('retains microsecond ordering for same-millisecond updates',async()=>{
  const {result}=await ready();
  act(()=>mocks.callbacks[0]({new:{...row,status:'processing',updated_at:'2026-11-01T10:01:00.123001Z'}}));
  act(()=>mocks.callbacks[0]({new:{...row,status:'paid',updated_at:'2026-11-01T10:01:00.123999Z'}}));
  expect(result.current.paymentStatus?.status).toBe('completed');
});
it('rejects wrong-owner query result before displaying it',async()=>{
  mocks.single.mockResolvedValue({data:{...row,user_id:other},error:null});
  const {result}=renderHook(()=>useRealTimePaymentStatus(order));
  await waitFor(()=>expect(mocks.single).toHaveBeenCalled());
  await waitFor(()=>expect(result.current.isLoading).toBe(false));
  expect(result.current.paymentStatus).toBeNull();
});

it('order switch ignores the previous pending query and callback',async()=>{
  let resolve!: (value:unknown)=>void;
  mocks.single.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const {result,rerender}=renderHook(({id})=>useRealTimePaymentStatus(id),{initialProps:{id:order}});
  await waitFor(()=>expect(mocks.single).toHaveBeenCalledTimes(1));
  mocks.single.mockResolvedValue({data:{...row,id:other},error:null});
  rerender({id:other});
  await waitFor(()=>expect(result.current.paymentStatus?.orderId).toBe(other));
  await act(async()=>resolve({data:{...row,status:'paid'},error:null}));
  act(()=>mocks.callbacks[0]({new:{...row,status:'paid',updated_at:'2026-11-01T10:02:00Z'}}));
  expect(result.current.paymentStatus?.orderId).toBe(other);expect(mocks.info).not.toHaveBeenCalled();
});
