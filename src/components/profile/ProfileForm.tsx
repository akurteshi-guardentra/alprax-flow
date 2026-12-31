import { useState, useEffect, useRef, useMemo, useLayoutEffect, useCallback, type ReactNode } from "react";
import { toast } from "sonner";
import { Actions } from "@/components/app/ui";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Profile } from "@/types/profile";
import { t } from "@/lib/language";
import { updateShownProfile } from "@/lib/shown-profile";
import { FullNameField } from "./form-fields/FullNameField";
import { PhoneNumberField } from "./form-fields/PhoneNumberField";
import { CountryField } from "./form-fields/CountryField";
import { LanguageField } from "./form-fields/LanguageField";

/** Empty, or 6 to 15 digits. People may put spaces and signs between them. */
const isPhoneNumber = (typed?: string | null) => !typed?.trim() || /^\+?\d{6,15}$/.test(typed.replace(/[\s().\-/]/g, ''));

interface ProfileFormProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
  /** Shows only these fields; all of them when left out. */
  section?: 'details' | 'country';
  /** More to choose, between the fields and the button. */
  children?: ReactNode;
}

export const ProfileForm = ({ profile, setProfile, section, children }: ProfileFormProps) => {
  const [loading, setLoading] = useState(false);
  const { user, loading: authLoading } = useAuth();
  const ownerId = !authLoading ? user?.id : undefined;
  const profileId = profile?.id;
  const scope = useMemo(() => ({ ownerId, profileId }), [ownerId, profileId]);
  const committed = useRef<typeof scope | null>(null);
  const pending = useRef<object | null>(null);
  const [baseline, setBaseline] = useState<{ scope: typeof scope; profile: Profile } | null>(null);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [autoSaving, setAutoSaving] = useState(false);
  const initialProfile = useRef(profile);
  useLayoutEffect(() => { initialProfile.current = profile; });
  useLayoutEffect(() => {
    committed.current = scope;
    pending.current = null;
    setLoading(false);
    setAutoSaving(false);
    const initial = initialProfile.current;
    setBaseline(ownerId && initial?.id === ownerId ? { scope, profile: { ...initial } } : null);
    return () => { committed.current = null; pending.current = null; };
  }, [scope, ownerId]);

  const ownsProfile = !!ownerId && profileId === ownerId;
  const originalProfile = baseline?.scope === scope ? baseline.profile : null;
  const hasUnsavedChanges = !!(ownsProfile && profile && originalProfile && (
    profile.full_name !== originalProfile.full_name ||
    profile.phone_number !== originalProfile.phone_number ||
    profile.country !== originalProfile.country ||
    profile.preferred_language !== originalProfile.preferred_language
  ));

  const saveProfile = useCallback(async (automatic: boolean) => {
    const current = () => !!ownerId && profile?.id === ownerId && committed.current === scope;
    if (!current() || !profile || !hasUnsavedChanges || pending.current) return;
    if (profile.phone_number !== originalProfile?.phone_number && !isPhoneNumber(profile.phone_number)) {
      if (!automatic) toast.error(t('Enter your phone number with digits only, or leave it empty.'), { id: 'phone' });
      return;
    }
    const operation = {};
    pending.current = operation;
    const snapshot = { ...profile };
    if (automatic) setAutoSaving(true);
    else setLoading(true);
    try {
      const { data: { user: verifiedUser }, error: authError } = await supabase.auth.getUser();
      if (!current()) return;
      if (authError || verifiedUser?.id !== ownerId) throw new Error('Profile owner unavailable');
      const { data, error } = await supabase
        .from('profiles')
        .update({
          full_name: snapshot.full_name,
          phone_number: snapshot.phone_number,
          country: snapshot.country,
          preferred_language: snapshot.preferred_language,
        })
        .eq('id', ownerId)
        .select('id')
        .maybeSingle();
      if (!current()) return;
      if (error?.message === 'Name not allowed') {
        toast.error(t("This name can't be used. Please enter your own name."), { id: 'name' }); // Once, although it is also saved automatically.
        return;
      }
      if (error || data?.id !== ownerId) throw new Error('Profile update unavailable');
      if (snapshot.full_name !== originalProfile?.full_name || snapshot.country !== originalProfile?.country || snapshot.preferred_language !== originalProfile?.preferred_language) {
        await updateShownProfile({ fullName: snapshot.full_name, country: snapshot.country, language: snapshot.preferred_language });
        if (!current()) return;
      }
      setBaseline({ scope, profile: snapshot });
      toast.success(automatic ? t('Profile saved automatically') : t('Profile updated successfully'));
    } catch {
      if (current()) {
        console.error('Profile save failed');
        if (!automatic) toast.error(t('Failed to update profile'));
      }
    } finally {
      if (current() && pending.current === operation) {
        pending.current = null;
        setLoading(false);
        setAutoSaving(false);
      }
    }
  }, [ownerId, profile, originalProfile, scope, hasUnsavedChanges]);

  useEffect(() => {
    if (!autoSaveEnabled || !hasUnsavedChanges) return;
    const timer = setTimeout(() => { void saveProfile(true); }, 2000);
    return () => clearTimeout(timer);
  }, [autoSaveEnabled, hasUnsavedChanges, saveProfile]);

  const handleSave = () => { void saveProfile(false); };

  if (!ownsProfile) {
    return <p role="status">{authLoading ? t('Loading profile...') : t('Profile unavailable for this account.')}</p>;
  }

  return (
    <>
      <div className="ax-fields">
        {section !== 'country' && <>
          <FullNameField profile={profile} setProfile={setProfile} />
          <PhoneNumberField profile={profile} setProfile={setProfile} />
        </>}
        {section !== 'details' && <>
          <CountryField profile={profile} setProfile={setProfile} />
          <LanguageField profile={profile} setProfile={setProfile} />
        </>}
        {children}
      </div>
      {hasUnsavedChanges && <p role="status" className="pt-4 text-[15px] font-semibold">{t('You have unsaved changes')}</p>}
      <Actions>
        <Button onClick={handleSave} disabled={loading || autoSaving || !hasUnsavedChanges} className="ax-btn red !rounded-full disabled:!opacity-100 transition-colors h-11">
          {loading || autoSaving ? t('Saving...') : t('Save changes')}
        </Button>
      </Actions>
    </>
  );
};
