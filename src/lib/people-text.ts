import { SIGNUP_COUNTRIES } from '@/lib/constants/countries';
import { countryCode } from '@/lib/land';
import { currentLanguage, t, translated } from '@/lib/language';

/** For countries that aren't offered at sign-up: the browser's own word, where it knows the language. */
function browserName(country: string): string | undefined {
  const code = countryCode(country), language = currentLanguage();
  if (!code || !Intl.DisplayNames?.supportedLocalesOf(language).length) return undefined;
  return new Intl.DisplayNames([language], { type: 'region', fallback: 'none' }).of(code);
}

/** A country in the person's language. Accounts hold its two-letter code or its English name. */
export function countryText(country: string | null | undefined): string | undefined {
  if (!country) return undefined;
  const name = SIGNUP_COUNTRIES.find(([code]) => code === country)?.[1] ?? country;
  return translated(name) ?? browserName(name) ?? name;
}

/** "To Arta in Kosovo". */
export function toPerson(name: string, country?: string | null): string {
  const place = countryText(country);
  return place ? t('To {name} in {country}', { name, country: place }) : t('To {name}', { name });
}
