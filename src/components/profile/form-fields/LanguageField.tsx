import { SelectField } from "@/components/app/ui";
import { Profile } from "@/types/profile";

interface LanguageFieldProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
}

const LANGUAGES = [["en", "English"], ["de", "German"], ["es", "Spanish"], ["fr", "French"], ["it", "Italian"]];

export const LanguageField = ({ profile, setProfile }: LanguageFieldProps) => (
  <div>
    <SelectField label="Language you prefer" value={LANGUAGES.some(([code]) => code === profile?.preferred_language) ? profile?.preferred_language : 'en'}
      onChange={event => { if (profile) setProfile({ ...profile, preferred_language: event.target.value }); }}>
      {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </SelectField>
    <p className="mt-1.5 text-sm text-app-muted">Alprax is only in English for now.</p>
  </div>
);
