import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { convertFiatToXLM, convertXLMToFiat, getExchangeRates, type SupportedCurrency } from '@/lib/currency/abstractionLayer';
import { AbstractPaymentService } from '@/services/payment/AbstractPaymentService';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), from: vi.fn(), send: vi.fn(), fund: vi.fn(), check: vi.fn(), decrypt: vi.fn(), key: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('@/lib/stellar/payment', () => ({ sendPayment: mocks.send, fundTestAccount: mocks.fund }));
vi.mock('@/lib/stellar/utils', () => ({ checkAddressExists: mocks.check }));
vi.mock('@/lib/security/encryption', () => ({ decryptStellarSecret: mocks.decrypt }));
vi.mock('@stellar/stellar-sdk', () => ({ Keypair: { fromSecret: mocks.key } }));
vi.mock('sonner', () => ({ toast: {} }));

const fetchMock = vi.fn();
const valid = { stellar: { usd: 0.12, eur: 0.11, gbp: 0.09 } };
function respond(body: unknown, ok = true) {
  fetchMock.mockResolvedValue({ ok, json: vi.fn().mockResolvedValue(body) });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  respond(valid);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('validated exchange rates', () => {
  it('maps all supported rates and fetches afresh', async () => {
    expect(await getExchangeRates()).toEqual({ USD: 0.12, EUR: 0.11, GBP: 0.09 });
    await getExchangeRates();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('rejects HTTP failure without reading the body', async () => {
    const json = vi.fn();
    fetchMock.mockResolvedValue({ ok: false, json });
    await expect(getExchangeRates()).rejects.toThrow('Exchange rates unavailable');
    expect(json).not.toHaveBeenCalled();
  });
  it.each([null, [], {}, { stellar: [] }, { stellar: null }, { stellar: { usd: 0.12, eur: 0.11 } }])('rejects malformed payload %j', async body => {
    respond(body);
    await expect(getExchangeRates()).rejects.toThrow('Exchange rates unavailable');
  });
  it.each(['usd', 'eur', 'gbp'])('validates every %s rate', async field => {
    for (const value of [0, -1, NaN, Infinity, -Infinity, '0.12', null, undefined, true]) {
      respond({ stellar: { ...valid.stellar, [field]: value } });
      await expect(getExchangeRates()).rejects.toThrow('Exchange rates unavailable');
    }
  });
  it.each(['fetch', 'json'])('sanitizes %s rejection without logging', async stage => {
    const warn = vi.spyOn(console, 'warn');
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    if (stage === 'fetch') fetchMock.mockRejectedValue(new Error('private provider payload'));
    else fetchMock.mockResolvedValue({ ok: true, json: vi.fn().mockRejectedValue(new Error('private provider payload')) });
    await expect(getExchangeRates()).rejects.toThrow(/^Exchange rates unavailable\. Please try again\.$/);
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});

describe.each([convertFiatToXLM, convertXLMToFiat])('conversion input boundary', convert => {
  it.each([-1, NaN, Infinity, -Infinity, '12', null, undefined])('rejects invalid amount %s before fetch', async amount => {
    await expect(convert(amount as number)).rejects.toThrow('Invalid currency conversion input');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(['JPY', 'usd', '__proto__', '', null, 3])('rejects unsupported currency %s before fetch', async currency => {
    await expect(convert(0, currency as SupportedCurrency)).rejects.toThrow('Invalid currency conversion input');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('returns zero without requiring rates', async () => {
    expect(await convert(0, 'EUR')).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('rejects unavailable rates', async () => {
    fetchMock.mockRejectedValue(new Error('unavailable'));
    await expect(convert(12)).rejects.toThrow('Exchange rates unavailable');
  });
});

describe('conversion outputs', () => {
  it('preserves supported currencies and precision', async () => {
    expect(await convertFiatToXLM(1)).toBe(8.3333333);
    expect(await convertFiatToXLM(11, 'EUR')).toBe(100);
    expect(await convertFiatToXLM(9, 'GBP')).toBe(100);
    expect(await convertXLMToFiat(33.333)).toBe(4);
    expect(await convertXLMToFiat(100, 'EUR')).toBe(11);
    expect(await convertXLMToFiat(100, 'GBP')).toBe(9);
  });
  it('rejects division overflow', async () => {
    respond({ stellar: { ...valid.stellar, usd: Number.MIN_VALUE } });
    await expect(convertFiatToXLM(Number.MAX_VALUE)).rejects.toThrow('Currency conversion amount unavailable');
  });
  it('rejects multiplication overflow', async () => {
    respond({ stellar: { ...valid.stellar, usd: Number.MAX_VALUE } });
    await expect(convertXLMToFiat(2)).rejects.toThrow('Currency conversion amount unavailable');
  });
  it('rejects positive fiat that rounds or underflows to zero XLM', async () => {
    await expect(convertFiatToXLM(1e-12)).rejects.toThrow('Currency conversion amount unavailable');
    respond({ stellar: { ...valid.stellar, usd: Number.MAX_VALUE } });
    await expect(convertFiatToXLM(Number.MIN_VALUE)).rejects.toThrow('Currency conversion amount unavailable');
  });
  it('allows tiny display balances rounded to zero', async () => {
    expect(await convertXLMToFiat(1e-12)).toBe(0);
  });
  it('contained payment service stops before rates or payment execution', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'owner-a' } } });
    const single = vi.fn()
      .mockResolvedValueOnce({ data: { encrypted_secret: 'synthetic-encrypted' } })
      .mockResolvedValueOnce({ data: { public_key: 'synthetic-recipient' } });
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), single };
    mocks.from.mockReturnValue(query);
    fetchMock.mockRejectedValue(new Error('private provider payload'));
    const result = await AbstractPaymentService.sendPayment({ recipientId: 'recipient', amount: 12, currency: 'USD' });
    expect(result.success).toBe(false);
    expect(result.error).toBe('Payments are temporarily unavailable. Please try again later.');
    expect(fetchMock).not.toHaveBeenCalled();
    for (const effect of [mocks.check, mocks.fund, mocks.decrypt, mocks.key, mocks.send]) expect(effect).not.toHaveBeenCalled();
  });
});
