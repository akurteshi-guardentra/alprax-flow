import { TextField } from "@/components/app/ui";
import { Profile } from "@/types/profile";

interface PhoneNumberFieldProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
}

export const PhoneNumberField = ({ profile, setProfile }: PhoneNumberFieldProps) => (
  <TextField label="Phone number" type="tel" autoComplete="tel" value={profile?.phone_number || ''} onChange={event => setProfile({ ...profile!, phone_number: event.target.value })} />
);
