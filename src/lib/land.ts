import type { Town } from '@/components/app/scenery/art';
import { countries } from './countries';

/** What a person's own country decides: how high the mountains are and how amounts are written. */
export interface Land { mountains: number; locale: string }

const LANDS: Record<string, Land> = {
  AT: { mountains: 1, locale: 'de-AT' }, CH: { mountains: 1, locale: 'de-CH' }, XK: { mountains: 0.95, locale: 'de-DE' }, AL: { mountains: 0.95, locale: 'de-DE' },
  ME: { mountains: 0.95, locale: 'de-DE' }, MK: { mountains: 0.85, locale: 'de-DE' }, SI: { mountains: 0.85, locale: 'sl-SI' }, HR: { mountains: 0.6, locale: 'hr-HR' },
  IT: { mountains: 0.7, locale: 'it-IT' }, GR: { mountains: 0.7, locale: 'el-GR' }, ES: { mountains: 0.6, locale: 'es-ES' }, FR: { mountains: 0.6, locale: 'fr-FR' },
  TR: { mountains: 0.6, locale: 'tr-TR' }, DE: { mountains: 0.5, locale: 'de-DE' }, NO: { mountains: 0.8, locale: 'nb-NO' }, SE: { mountains: 0.4, locale: 'sv-SE' },
  GB: { mountains: 0.36, locale: 'en-GB' }, IE: { mountains: 0.36, locale: 'en-IE' }, NL: { mountains: 0.3, locale: 'nl-NL' }, BE: { mountains: 0.3, locale: 'nl-BE' },
  DK: { mountains: 0.3, locale: 'da-DK' }, FI: { mountains: 0.3, locale: 'fi-FI' }, LU: { mountains: 0.36, locale: 'fr-LU' }, US: { mountains: 0.6, locale: 'en-US' },
};
const ELSEWHERE: Land = { mountains: 0.6, locale: 'en-US' };
/** Only countries with a drawn town of their own. Anywhere else is a plain village, never another country's landmark. */
const TOWN_OF: Record<string, Town> = { XK: 'prishtina', AT: 'vienna', DE: 'berlin', TR: 'istanbul', GB: 'london' };

const codeByName = new Map(countries.map(({ value, label }) => [label.toLowerCase(), value.toUpperCase()]));
codeByName.set('kosovo', 'XK').set('türkiye', 'TR');

/** Accounts hold either a country's name or its two-letter code. */
export function countryCode(country: unknown): string | null {
  if (typeof country !== 'string' || !country.trim()) return null;
  const value = country.trim();
  return /^[a-z]{2}$/i.test(value) ? value.toUpperCase() : codeByName.get(value.toLowerCase()) ?? null;
}
export const landOf = (country: unknown): Land => LANDS[countryCode(country) ?? ''] ?? ELSEWHERE;
export const townOf = (country: unknown): Town => TOWN_OF[countryCode(country) ?? ''] ?? 'village';
