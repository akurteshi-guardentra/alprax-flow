import { LANGUAGES, t, useLanguage } from '@/lib/language';
import { pickLanguage } from '@/lib/pick-language';

/** Shqip, Deutsch or English, for people who aren't signed in. */
export function LanguagePills() {
  const shown = useLanguage();
  return (
    <div role="group" aria-label={t('Language')} className="ax-pills mt-4 justify-center">
      {LANGUAGES.map(([code, name]) => <button key={code} type="button" lang={code} aria-pressed={shown === code} onClick={() => void pickLanguage(code)} className="!min-h-11 !px-4 text-[15px]">{name}</button>)}
    </div>
  );
}
