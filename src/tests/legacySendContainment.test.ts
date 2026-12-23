import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AbstractPaymentService, type UserPaymentParams } from '@/services/payment/AbstractPaymentService';
import { sendPayment } from '@/lib/stellar/payment';

const effects = vi.hoisted(() => ({
  auth: vi.fn(), from: vi.fn(), invoke: vi.fn(), account: vi.fn(), decrypt: vi.fn(), legacy: vi.fn(),
  load: vi.fn(), submit: vi.fn(), queue: vi.fn(), log: vi.fn(), haptic: vi.fn(), toast: vi.fn(),
  key: vi.fn(), build: vi.fn(), operation: vi.fn(), asset: vi.fn(), memo: vi.fn(), rate: vi.fn(),
  currency: vi.fn(), convert: vi.fn(), balance: vi.fn(), fetch: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: effects.auth }, from: effects.from, functions: { invoke: effects.invoke } } }));
vi.mock('@/lib/stellar/account', () => ({ getAccount: effects.account }));
vi.mock('@/lib/stellar/config', () => ({ server: { loadAccount: effects.load, submitTransaction: effects.submit }, networkPassphrase: 'synthetic' }));
vi.mock('@/lib/security/encryption', () => ({ decryptStellarSecret: effects.decrypt, isLegacyFormat: effects.legacy }));
vi.mock('@/services/TransactionQueueService', () => ({ TransactionQueueService: { queueTransaction: effects.queue } }));
vi.mock('@/services/PaymentErrorService', () => ({ PaymentErrorService: { logError: effects.log } }));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: effects.haptic }));
vi.mock('sonner', () => ({ toast: { success: effects.toast, error: effects.toast, info: effects.toast } }));
vi.mock('@stellar/stellar-sdk', () => ({ Keypair: { fromSecret: effects.key }, TransactionBuilder: effects.build, Operation: { payment: effects.operation }, Asset: { native: effects.asset }, Memo: { text: effects.memo } }));
vi.mock('@/lib/currency/abstractionLayer', () => ({ convertFiatToXLM: effects.convert, convertXLMToFiat: effects.convert, getExchangeRates: effects.rate, getUserPreferredCurrency: effects.currency }));
vi.mock('@/lib/stellar/utils', () => ({ checkAddressExists: effects.load, getBalance: effects.balance }));

const unavailable = 'Payments are temporarily unavailable. Please try again later.';
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
  vi.stubGlobal('fetch', effects.fetch);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function expectNoEffects() {
  for (const effect of Object.values(effects)) expect(effect).not.toHaveBeenCalled();
  expect(console.log).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
  expect(console.error).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
}

describe('legacy sender containment', () => {
  it.each([
    { recipientId: 'synthetic-recipient', amount: 12, currency: 'USD', memo: 'synthetic' },
    { recipientId: '', amount: -1 },
    { recipientId: 'private-recipient', amount: Infinity, currency: 'unsupported' },
    null,
    undefined,
  ])('abstract entrypoint returns unavailable without effects for %j', async params => {
    expect(await AbstractPaymentService.sendPayment(params as UserPaymentParams)).toEqual({
      success: false, error: unavailable, timestamp: '2026-11-01T12:00:00.000Z',
    });
    expectNoEffects();
  });
  it.each([
    ['G' + 'A'.repeat(55), '12'],
    ['', '-1'],
    ['private-recipient', 'NaN'],
    [null, null],
    [undefined, undefined],
  ])('direct entrypoint returns unavailable without effects for %j', async (destination, amount) => {
    expect(await sendPayment(destination as string, amount as string, 'XLM', 'name', 'id', 'memo', { recipient_country: 'synthetic' })).toEqual({
      success: false, error: unavailable, errorType: 'unavailable',
    });
    expectNoEffects();
  });
});
