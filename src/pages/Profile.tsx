import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Actions, AppButton, Note, Screen } from "@/components/app/ui";
import { BillCountries } from "@/components/bills/BillCountries";
import { ProfileForm } from "@/components/profile/ProfileForm";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Profile as ProfileType } from "@/types/profile";
import { t } from "@/lib/language";
import { givenAtSignUp } from "@/lib/shown-profile";
import { eurosEnabled } from "@/services/stellar/euro-config";

type Section = 'details' | 'country';

/** Your details, or your country and language: two short screens over the same saved profile. */
const Profile = ({ section = 'details' }: { section?: Section }) => {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  return (
    <Screen title={section === 'country' ? t('Country and language') : t('Your details')} onBack={() => navigate('/profile')}>
      {loading ? <p role="status">{t('Loading profile...')}</p>
        : !user?.id ? <p role="status">{t('Sign in to view your profile.')}</p>
        : <OwnedProfile key={user.id} ownerId={user.id} section={section} />}
    </Screen>
  );
};

const OwnedProfile = ({ ownerId, section }: { ownerId: string; section: Section }) => {
  const [profile, setProfile] = useState<ProfileType | null>(null);
  const [loading, setLoading] = useState(true);

  const active = useRef<object | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  useLayoutEffect(() => {
    const scope = {};
    active.current = scope;
    return () => { if (active.current === scope) active.current = null; };
  }, []);

  useEffect(() => {
    const scope = active.current;
    let live = true;
    const current = () => live && scope !== null && active.current === scope;
    const fetchProfile = async () => {
      try {
        const verified = await supabase.auth.getUser();
        if (!current()) return;
        if (verified.error || verified.data.user?.id !== ownerId) throw new Error('Profile owner unavailable');
        const { data, error } = await supabase.from('profiles').select('*').eq('id', ownerId).maybeSingle();
        if (!current()) return;
        if (error) throw new Error('Profile read unavailable');
        const finalOwner = await supabase.auth.getUser();
        if (!current()) return;
        if (finalOwner.error || finalOwner.data.user?.id !== ownerId) throw new Error('Profile owner unavailable');
        if (!data) { setFailure(t('Your profile is not available.')); return; }
        if (data.id !== ownerId) throw new Error('Profile owner mismatch');
        // Before the account is set up, the profile is still empty. Show what the person told us already.
        const given = givenAtSignUp(finalOwner.data.user.user_metadata, data);
        setProfile({ ...data, ...given, kyc_level: (data.kyc_level as 'pending' | 'verified' | 'basic') || 'basic' } as ProfileType);
      } catch {
        if (current()) { setFailure(t('Failed to load profile.')); toast.error(t('Failed to load profile')); }
      } finally {
        if (current()) setLoading(false);
      }
    };
    void fetchProfile();
    return () => { live = false; };
  }, [ownerId, attempt]);

  const updateProfile = (next: ProfileType) => {
    if (active.current && next.id === ownerId) setProfile(next);
  };
  if (loading) return <p role="status">{t('Loading profile...')}</p>;
  if (!profile) {
    return <>
      <p role="status">{failure ?? t('Your profile is not available.')}</p>
      <Actions><AppButton onClick={() => { if (active.current) { setLoading(true); setFailure(null); setAttempt(value => value + 1); } }}>{t('Retry')}</AppButton></Actions>
    </>;
  }
  return <>
    <ProfileForm profile={profile} setProfile={updateProfile} section={section}>{section === 'country' && eurosEnabled && <BillCountries />}</ProfileForm>
    {section === 'country' && <Note title={t('Why we ask')} className="mt-5 [@media(max-height:500px)]:hidden">{t('Your country decides the money you see and how you can pay in.')}</Note>}
  </>;
};

export default Profile;
