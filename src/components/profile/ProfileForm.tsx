import { useState, useEffect, useRef, useMemo, useLayoutEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Profile } from "@/types/profile";
import { useNavigate } from "react-router-dom";
import { RefreshCw, Save } from "lucide-react";
import { FullNameField } from "./form-fields/FullNameField";
import { PhoneNumberField } from "./form-fields/PhoneNumberField";
import { CountryField } from "./form-fields/CountryField";
import { LanguageField } from "./form-fields/LanguageField";
import { Shield, ExternalLink, AlertTriangle } from "lucide-react";
import { useKYC } from "@/hooks/useKYC";
import { useOptimizedAnimations } from "@/hooks/use-optimized-animations";
import { motion } from "framer-motion";
import { useAuth } from "@/contexts/AuthContext";
import { useMobile } from "@/hooks/use-mobile";
import { useDataSaverMode } from "@/hooks/use-data-saver";
import { User } from "lucide-react";

interface ProfileFormProps {
  profile: Profile | null;
  setProfile: (profile: Profile) => void;
}

export const ProfileForm = ({ profile, setProfile }: ProfileFormProps) => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const { status: kycStatus } = useKYC();
  const { shouldAnimate, getTransition } = useOptimizedAnimations();
  const { isMobile } = useMobile();
  const { isLowEndDevice } = useDataSaverMode();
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
      if (error || data?.id !== ownerId) throw new Error('Profile update unavailable');
      setBaseline({ scope, profile: snapshot });
      toast.success(automatic ? 'Profile saved automatically' : 'Profile updated successfully');
    } catch {
      if (current()) {
        console.error('Profile save failed');
        if (!automatic) toast.error('Failed to update profile');
      }
    } finally {
      if (current() && pending.current === operation) {
        pending.current = null;
        setLoading(false);
        setAutoSaving(false);
      }
    }
  }, [ownerId, profile, scope, hasUnsavedChanges]);

  useEffect(() => {
    if (!autoSaveEnabled || !hasUnsavedChanges) return;
    const timer = setTimeout(() => { void saveProfile(true); }, 2000);
    return () => clearTimeout(timer);
  }, [autoSaveEnabled, hasUnsavedChanges, saveProfile]);

  const handleSave = () => { void saveProfile(false); };

  if (!ownsProfile) {
    return <p role="status">{authLoading ? "Loading profile..." : "Profile unavailable for this account."}</p>;
  }

  return (
    <motion.div 
      className="space-y-6"
      initial={shouldAnimate ? { opacity: 0 } : undefined}
      animate={{ opacity: 1 }}
      transition={getTransition({ duration: 0.3 })}
    >
      <div className="bg-slate-800/30 backdrop-blur-sm rounded-xl border border-slate-700/50 p-6">
        <h3 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
          <User className="h-5 w-5 text-blue-400" />
          Personal Information
        </h3>
        <div className="grid gap-5">
          <FullNameField profile={profile} setProfile={setProfile} />
          <PhoneNumberField profile={profile} setProfile={setProfile} />
          <CountryField profile={profile} setProfile={setProfile} />
          <LanguageField profile={profile} setProfile={setProfile} />
        </div>
      </div>

      {hasUnsavedChanges && (
        <motion.div 
          className="p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg text-sm text-yellow-200 flex items-center gap-2"
          initial={shouldAnimate ? { opacity: 0, height: 0 } : undefined}
          animate={{ opacity: 1, height: 'auto' }}
          transition={getTransition({ duration: 0.3 })}
        >
          <AlertTriangle className="h-4 w-4" />
          <span>You have unsaved changes</span>
        </motion.div>
      )}

      <div className="bg-slate-800/30 backdrop-blur-sm rounded-xl border border-slate-700/50 p-6">
        <div className="space-y-4">
          <Button 
            onClick={handleSave}
            disabled={loading || autoSaving || !hasUnsavedChanges}
            className={`w-full ${
              hasUnsavedChanges ? "bg-primary hover:bg-primary/90" : "bg-gray-500/50"
            } text-white transition-colors h-11`}
          >
            {loading ? (
              <>
                <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                Saving...
              </>
            ) : autoSaving ? (
              <>
                <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                Auto-saving...
              </>
            ) : (
              <>
                <Save className="h-4 w-4 mr-2" />
                Save Changes
              </>
            )}
          </Button>
          
          <div className="text-xs flex items-center justify-center gap-2 text-white/60">
            <input
              type="checkbox"
              checked={autoSaveEnabled}
              onChange={(e) => setAutoSaveEnabled(e.target.checked)}
              className="rounded border-white/20 bg-white/10 text-primary"
            />
            <span>Enable auto-save</span>
          </div>
        </div>
      </div>

      <div className="bg-slate-800/30 backdrop-blur-sm rounded-xl border border-slate-700/50 p-6">
        <h3 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
          <Shield className="h-5 w-5 text-green-400" />
          Account Security
        </h3>
        <div className={`${isLowEndDevice ? "space-y-3" : "grid grid-cols-1 md:grid-cols-2 gap-3"}`}>
          <Button 
            variant="outline" 
            className="w-full flex items-center justify-center gap-2 border-white/10 hover:bg-white/5 text-white"
            onClick={() => navigate('/kyc')}
          >
            <Shield className="h-4 w-4" />
            {isMobile ? 'KYC Verification' : `KYC Status: ${kycStatus ? kycStatus.toString().charAt(0).toUpperCase() + kycStatus.toString().slice(1) : 'Not Started'}`}
          </Button>
          
          <Button 
            variant="outline" 
            className="w-full flex items-center justify-center gap-2 border-white/10 hover:bg-white/5 text-white"
            onClick={() => navigate('/settings')}
          >
            <ExternalLink className="h-4 w-4" />
            Advanced Settings
          </Button>
        </div>
      </div>
    </motion.div>
  );
};
