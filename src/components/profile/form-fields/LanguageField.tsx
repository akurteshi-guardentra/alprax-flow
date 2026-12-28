import { SelectField } from "@/components/app/ui";
import { LANGUAGES, t, useLanguage, type Language } from "@/lib/language";
import { pickLanguage } from "@/lib/pick-language";
import { Profile } from "@/types/profile";

interface LanguageFieldProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
}

/** Changes the app at once. The device remembers it; the profile keeps it for messages from Alprax. */
export const LanguageField = ({ profile, setProfile }: LanguageFieldProps) => {
  const shown = useLanguage();
  return (
    <SelectField label={t("Language")} value={shown} onChange={event => {
      const next = event.target.value as Language;
      void pickLanguage(next);
      if (profile) setProfile({ ...profile, preferred_language: next });
    }}>
      {LANGUAGES.map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
    </SelectField>
  );
};
