import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({auth:{user:{id:'owner-a'} as {id:string}|null,loading:false},history:vi.fn()}));
vi.mock('@/contexts/AuthContext',()=>({useAuth:()=>mocks.auth}));
vi.mock('@/services/PaymentService',()=>({PaymentService:{getFundingTransactions:mocks.history}}));
import { useFundingTransactions } from '@/hooks/useFundingTransactions';
beforeEach(()=>{vi.clearAllMocks();mocks.auth={user:{id:'owner-a'},loading:false};mocks.history.mockResolvedValue([{id:'history-a'}]);});
function setup() {
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  const wrapper=({children}:{children:ReactNode})=><QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return {client,...renderHook(()=>useFundingTransactions(),{wrapper})};
}
it('keys funding history by owner and hides prior data immediately on account switch',async()=>{
  const {result,rerender,unmount,client}=setup();
  await waitFor(()=>expect(result.current.transactions).toEqual([{id:'history-a'}]));
  expect(mocks.history).toHaveBeenCalledWith('owner-a');
  let resolve!:(value:unknown)=>void;mocks.history.mockReturnValue(new Promise(done=>{resolve=done;}));
  mocks.auth={user:{id:'owner-b'},loading:false};rerender();
  expect(result.current.transactions).toEqual([]);
  await act(async()=>resolve([{id:'history-b'}]));
  await waitFor(()=>expect(result.current.transactions).toEqual([{id:'history-b'}]));
  expect(mocks.history).toHaveBeenCalledWith('owner-b');unmount();client.clear();
});
it('late previous-owner response never becomes current-owner history',async()=>{
  let resolve!:(value:unknown)=>void;mocks.history.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const {result,rerender,unmount,client}=setup();
  await waitFor(()=>expect(mocks.history).toHaveBeenCalledWith('owner-a'));
  mocks.history.mockResolvedValue([{id:'history-b'}]);mocks.auth={user:{id:'owner-b'},loading:false};rerender();
  await waitFor(()=>expect(result.current.transactions).toEqual([{id:'history-b'}]));
  await act(async()=>resolve([{id:'history-a'}]));
  expect(result.current.transactions).toEqual([{id:'history-b'}]);unmount();client.clear();
});
it.each([true,false])('does not fetch during loading/logged out, including manual refetch (%s)',async loading=>{
  mocks.auth={user:null,loading};const {result,unmount,client}=setup();
  await act(async()=>{await result.current.refetch();});
  expect(result.current.transactions).toEqual([]);expect(mocks.history).not.toHaveBeenCalled();unmount();client.clear();
});
it('logout removes displayed history immediately',async()=>{
  const {result,rerender,unmount,client}=setup();
  await waitFor(()=>expect(result.current.transactions).toHaveLength(1));
  mocks.auth={user:null,loading:false};rerender();
  expect(result.current.transactions).toEqual([]);unmount();client.clear();
});

it('auth loading hides cached owner data and blocks manual service refresh',async()=>{
  const {result,rerender,unmount,client}=setup();
  await waitFor(()=>expect(result.current.transactions).toHaveLength(1));
  mocks.history.mockClear();mocks.auth={user:{id:'owner-a'},loading:true};rerender();
  expect(result.current.transactions).toEqual([]);
  await act(async()=>{await result.current.refetch();});expect(mocks.history).not.toHaveBeenCalled();unmount();client.clear();
});
