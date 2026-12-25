import { TextField } from "@/components/app/ui";
import { Profile } from "@/types/profile";

interface FullNameFieldProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
}

export const FullNameField = ({ profile, setProfile }: FullNameFieldProps) => (
  <TextField label="Full name" autoComplete="name" value={profile?.full_name || ''} onChange={event => setProfile({ ...profile!, full_name: event.target.value })} />
);
