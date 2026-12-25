import { SelectField } from "@/components/app/ui";
import { SIGNUP_COUNTRIES } from "@/lib/constants/countries";
import { Profile } from "@/types/profile";

interface CountryFieldProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
}

export const CountryField = ({ profile, setProfile }: CountryFieldProps) => {
  const value = profile?.country || '';
  // Older profiles may hold a name, or a country that isn't offered at sign-up. Keep it until the person changes it.
  const known = SIGNUP_COUNTRIES.some(([code]) => code === value);
  return (
    <SelectField label="Where do you live?" autoComplete="country" value={value} onChange={event => { if (profile) setProfile({ ...profile, country: event.target.value }); }}>
      {!value && <option value="" disabled>Choose a country</option>}
      {value && !known && <option value={value}>{value}</option>}
      {SIGNUP_COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </SelectField>
  );
};
