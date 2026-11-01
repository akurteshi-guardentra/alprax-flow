import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), invoke: vi.fn(), success: vi.fn(), error: vi.fn(), refresh: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: mocks.getUser }, from: mocks.from, functions: { invoke: mocks.invoke },
} }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ refreshBalance: mocks.refresh }) }));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: vi.fn() }));
import { StripePaymentService } from '@/services/StripePaymentService';
import { PaymentService } from '@/services/PaymentService';
import { usePaymentFlow } from '@/hooks/usePaymentFlow';

const orderId = '11111111-1111-4111-8111-111111111111';
const paymentIntentId = 'pi_test1234567890';
const created = { orderId, paymentIntentId, clientSecret: 'synthetic-secret' };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'synthetic-user' } } });
  mocks.invoke.mockImplementation(name => Promise.resolve({
    data: name === 'create-payment-intent' ? created : { success: false }, error: null,
  }));
});

describe('payment identifier boundary', () => {
  it.each([[orderId, orderId], [paymentIntentId, paymentIntentId], [paymentIntentId, ''], ['', orderId]])(
    'rejects malformed or conflated identifiers before authentication (%s, %s)', async (intent, order) => {
      expect(await PaymentService.confirmPayment(intent, order)).toBe(false);
      expect(mocks.getUser).not.toHaveBeenCalled();
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );
  it('keeps provider and order identifiers separate on confirmation', async () => {
    await PaymentService.confirmPayment(paymentIntentId, orderId);
    expect(mocks.invoke).toHaveBeenCalledWith('confirm-payment', { body: { paymentIntentId, orderId } });
  });
  it.each([null, {}, { ...created, orderId: paymentIntentId }, { ...created, paymentIntentId: orderId }, { ...created, clientSecret: '' }])(
    'rejects malformed creation responses (%#)', async response => {
      mocks.invoke.mockResolvedValue({ data: response, error: null });
      expect(await PaymentService.createPaymentIntent(1000)).toBeNull();
    },
  );
  it.each(['true', 'false'])('does not interpret truthy nonboolean success %s as confirmation', async success => {
    mocks.invoke.mockResolvedValue({ data: { success }, error: null });
    expect(await PaymentService.confirmPayment(paymentIntentId, orderId)).toBe(false);
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it('does not claim that confirmed provider payment is credited', async () => {
    mocks.invoke.mockResolvedValue({ data: { success: true }, error: null });
    expect(await PaymentService.confirmPayment(paymentIntentId, orderId)).toBe(true);
    expect(mocks.success).toHaveBeenCalledWith('Payment confirmed. Funding settlement is pending verification.');
  });
});

describe('payment flow keeps the current provider/order pair', () => {
  it('passes the actual provider ID and order UUID from creation', async () => {
    const { result } = renderHook(() => usePaymentFlow());
    await act(async () => { await result.current.createPaymentIntent(1000); });
    mocks.invoke.mockClear();
    await act(async () => { await result.current.confirmPayment(); });
    expect(mocks.invoke).toHaveBeenCalledWith('confirm-payment', { body: { paymentIntentId, orderId } });
  });
  it('rejects an explicit provider ID belonging to a different current payment', async () => {
    const { result } = renderHook(() => usePaymentFlow());
    await act(async () => { await result.current.createPaymentIntent(1000); });
    mocks.invoke.mockClear();
    await act(async () => { expect(await result.current.confirmPayment('pi_different123456')).toBe(false); });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('requires a current order even when given a provider ID', async () => {
    const { result } = renderHook(() => usePaymentFlow());
    await act(async () => { expect(await result.current.confirmPayment(paymentIntentId)).toBe(false); });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});

describe('Stripe service response boundary',()=>{
  const confirmed={success:true,status:'succeeded',orderId,amount:10.5,currency:'usd'};
  it.each([{success:'true'},{success:1},{status:'processing'},{orderId:'33333333-3333-4333-8333-333333333333'},
    {amount:'10.50'},{amount:NaN},{currency:null}])('rejects malformed confirmation %#',async patch=>{
    mocks.invoke.mockResolvedValue({data:{...confirmed,...patch},error:null});
    expect((await StripePaymentService.confirmPayment(paymentIntentId,orderId)).success).toBe(false);
  });
  it('accepts only a matching literal successful confirmation',async()=>{
    mocks.invoke.mockResolvedValue({data:confirmed,error:null});
    expect(await StripePaymentService.confirmPayment(paymentIntentId,orderId)).toMatchObject(confirmed);
  });
  it('does not send conflated IDs to the endpoint',async()=>{
    expect((await StripePaymentService.confirmPayment(orderId,orderId)).success).toBe(false);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it.each([{clientSecret:true},{paymentIntentId:orderId},{orderId:paymentIntentId}])('rejects malformed creation %#',async patch=>{
    mocks.invoke.mockResolvedValue({data:{...created,...patch},error:null});
    expect(await StripePaymentService.createPaymentIntent(10.5)).toBeNull();
  });
});

describe('Stripe service malformed transport and request isolation',()=>{
  it.each([null,[],true,'success',{}])('rejects malformed confirmation body %#',async data=>{
    mocks.invoke.mockResolvedValue({data,error:null});
    expect((await StripePaymentService.confirmPayment(paymentIntentId,orderId)).success).toBe(false);
  });
  it.each([NaN,Infinity,0,-1,1000001])('rejects invalid creation amount %s before auth',async amount=>{
    expect(await StripePaymentService.createPaymentIntent(amount)).toBeNull();
    expect(mocks.getUser).not.toHaveBeenCalled();expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('does not return or toast transport details',async()=>{
    mocks.invoke.mockResolvedValue({data:null,error:{message:'synthetic-secret'}});
    expect(await StripePaymentService.confirmPayment(paymentIntentId,orderId)).toEqual({success:false,error:'Payment confirmation requires verification'});
    await StripePaymentService.createPaymentIntent(10.5);
    expect(mocks.error).toHaveBeenCalledWith('Failed to create payment intent');
  });
  it('keeps a valid non-success provider result unsuccessful',async()=>{
    mocks.invoke.mockResolvedValue({data:{success:false,status:'processing',orderId,amount:10.5,currency:'usd',error:'synthetic-secret'},error:null});
    expect(await StripePaymentService.confirmPayment(paymentIntentId,orderId)).toEqual({success:false,status:'processing',orderId,amount:10.5,currency:'usd',error:'Payment was not confirmed'});
  });
});

it.each([
  ['currency',()=>StripePaymentService.createPaymentIntent(10.5,'xyz')],
  ['description',()=>StripePaymentService.createPaymentIntent(10.5,'usd','x'.repeat(501))],
  ['metadata size',()=>StripePaymentService.createPaymentIntent(10.5,'usd',undefined,{value:'x'.repeat(2001)})],
  ['metadata type',()=>StripePaymentService.createPaymentIntent(10.5,'usd',undefined,{value:1} as unknown as Record<string,string>)],
] as const)('rejects invalid creation %s before auth',async(_name,request)=>{
  expect(await request()).toBeNull();expect(mocks.getUser).not.toHaveBeenCalled();expect(mocks.invoke).not.toHaveBeenCalled();
});

it('funding history rejects a changed verified owner before querying',async()=>{
  mocks.getUser.mockResolvedValue({data:{user:{id:'owner-b'}}});
  expect(await PaymentService.getFundingTransactions('owner-a')).toEqual([]);
  expect(mocks.from).not.toHaveBeenCalled();
});

it('funding history denies an auth error even when a user object is supplied',async()=>{
  mocks.getUser.mockResolvedValue({data:{user:{id:'owner-a'}},error:{message:'synthetic'}});
  expect(await PaymentService.getFundingTransactions('owner-a')).toEqual([]);expect(mocks.from).not.toHaveBeenCalled();
});
