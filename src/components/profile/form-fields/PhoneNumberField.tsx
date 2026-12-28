import { TextField } from "@/components/app/ui";
import { Profile } from "@/types/profile";
import { t } from "@/lib/language";

interface PhoneNumberFieldProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
}

export const PhoneNumberField = ({ profile, setProfile }: PhoneNumberFieldProps) => (
  <TextField label={t('Phone number')} type="tel" autoComplete="tel" value={profile?.phone_number || ''} onChange={event => setProfile({ ...profile!, phone_number: event.target.value })} />
);
