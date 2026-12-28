import { afterEach, expect, it } from 'vitest';
import { countryCode, landOf, townOf } from '@/lib/land';
import { decimalMark, formatMoney, moneyParts, setMoneyLocale } from '@/lib/transfer-display';

afterEach(() => setMoneyLocale('en-US'));

it('reads a country from a name or a code, and never guesses an unknown one', () => {
  expect(countryCode('Austria')).toBe('AT');
  expect(countryCode(' xk ')).toBe('XK');
  expect(countryCode('Kosovo')).toBe('XK');
  for (const unknown of ['', '  ', 'Atlantis', null, undefined, 7]) expect(countryCode(unknown)).toBeNull();
});

it("draws a landmark only for a country that has its own, never another country's", () => {
  expect(townOf('AT')).toBe('vienna');
  expect(townOf('FR')).toBe('village');
  expect(townOf(null)).toBe('village');
});

it("writes money the way the person's own country does", () => {
  setMoneyLocale(landOf('DE').locale);
  expect(formatMoney(1240.5, 'EUR').replace(/\s/g, ' ')).toBe('1.240,50 €');
  expect(moneyParts(1240.5, 'EUR')).toMatchObject({ main: '1.240', cents: ',50', after: '€' });
  expect(decimalMark()).toBe(',');
  setMoneyLocale(landOf('GB').locale);
  expect(formatMoney(1240.5, 'GBP')).toBe('£1,240.50');
  expect(moneyParts(1240.5, 'GBP')).toMatchObject({ main: '£1,240', cents: '.50', after: '' });
  expect(decimalMark()).toBe('.');
});
