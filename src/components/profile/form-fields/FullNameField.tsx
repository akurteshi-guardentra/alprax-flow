import { TextField } from "@/components/app/ui";
import { Profile } from "@/types/profile";
import { t } from "@/lib/language";

interface FullNameFieldProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
}

export const FullNameField = ({ profile, setProfile }: FullNameFieldProps) => (
  <TextField label={t('Full name')} autoComplete="name" maxLength={100} value={profile?.full_name || ''} onChange={event => setProfile({ ...profile!, full_name: event.target.value })} />
);
