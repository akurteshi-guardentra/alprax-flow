import { useAuth } from "@/contexts/AuthContext";

import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, User, Shield } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Profile as ProfileType } from "@/types/profile";
import { ProfileForm } from "@/components/profile/ProfileForm";
import { ProfileAvatar } from "@/components/profile/ProfileAvatar";
import { ProfileCompletionCard } from "@/components/profile/ProfileCompletionCard";
import { ProfileSecurity } from "@/components/profile/ProfileSecurity";
import { ProfileTransactions } from "@/components/profile/ProfileTransactions";

const Profile = () => {
  const { user, loading } = useAuth();
  if (loading) return <p role="status">Loading profile...</p>;
  if (!user?.id) return <p role="status">Sign in to view your profile.</p>;
  return <OwnedProfile key={user.id} ownerId={user.id} />;
};

const OwnedProfile = ({ ownerId }: { ownerId: string }) => {
  const navigate = useNavigate();
  const [profile, setProfile] = useState<ProfileType | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'profile' | 'security' | 'transactions'>('profile');
  const formRef = useRef<HTMLDivElement>(null);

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
        if (!data) { setFailure('Your profile is not available.'); return; }
        if (data.id !== ownerId) throw new Error('Profile owner mismatch');
        setProfile({ ...data, kyc_level: (data.kyc_level as 'pending' | 'verified' | 'basic') || 'basic' } as ProfileType);
      } catch {
        if (current()) { setFailure('Failed to load profile.'); toast.error('Failed to load profile'); }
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
  if (loading) return <p role="status">Loading profile...</p>;
  if (!profile) return <div><p role="status">{failure ?? 'Your profile is not available.'}</p><Button onClick={() => { if (active.current) { setLoading(true); setFailure(null); setAttempt(value => value + 1); } }}>Retry</Button></div>;
  const getKycBadgeColor = (kycLevel: string | null) => {
    switch (kycLevel) {
      case 'verified':
        return 'bg-green-500';
      case 'pending':
        return 'bg-yellow-500';
      case 'basic':
      default:
        return 'bg-blue-500';
    }
  };

  return (
    <div className="min-h-screen modern-gradient relative overflow-hidden">
      {/* Enhanced premium background elements */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 -right-40 w-96 h-96 bg-blue-500/20 rounded-full blur-3xl animate-modern-float"></div>
        <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-purple-500/20 rounded-full blur-3xl animate-modern-float" style={{ animationDelay: '2s' }}></div>
        <div className="absolute top-1/3 right-1/3 w-48 h-48 bg-cyan-500/15 rounded-full blur-xl animate-modern-pulse"></div>
      </div>

      <div className="relative z-10 p-4 sm:p-6 lg:p-8">
        <div className="max-w-4xl mx-auto">
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center gap-4 mb-8"
          >
            <Button 
              variant="ghost" 
              onClick={() => navigate(-1)}
              className="glass-card-hover text-white border-none"
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back
            </Button>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
          >
            <Card className="glass-card modern-shadow">
              <CardHeader className="text-center">
                <CardTitle className="text-2xl font-bold text-white flex items-center justify-center gap-2">
                  <User className="h-6 w-6" />
                  Profile Management
                </CardTitle>
                {profile?.kyc_level && (
                  <Badge 
                    variant="secondary"
                    className={`${getKycBadgeColor(profile.kyc_level)} text-white`}
                  >
                    <Shield className="h-4 w-4 mr-1" />
                    KYC Level: {profile.kyc_level.charAt(0).toUpperCase() + profile.kyc_level.slice(1)}
                  </Badge>
                )}
              </CardHeader>
              <CardContent>
                {/* Tab Navigation */}
                <div className="flex gap-2 mb-6 p-1 bg-white/5 rounded-lg">
                  <Button
                    variant={activeTab === 'profile' ? 'default' : 'ghost'}
                    onClick={() => setActiveTab('profile')}
                    className="flex-1"
                  >
                    Profile
                  </Button>
                  <Button
                    variant={activeTab === 'security' ? 'default' : 'ghost'}
                    onClick={() => setActiveTab('security')}
                    className="flex-1"
                  >
                    Security
                  </Button>
                  <Button
                    variant={activeTab === 'transactions' ? 'default' : 'ghost'}
                    onClick={() => setActiveTab('transactions')}
                    className="flex-1"
                  >
                    Transactions
                  </Button>
                </div>

                {/* Tab Content */}
                {activeTab === 'profile' && (
                  <div>
                    <ProfileAvatar profile={profile} />
                    <div className="mb-6">
                      <ProfileCompletionCard 
                        profile={profile}
                        onAddMissing={(field) => {
                          if (formRef.current) {
                            formRef.current.scrollIntoView({ behavior: 'smooth' });
                          }
                        }}
                      />
                    </div>
                    <div ref={formRef}>
                      <ProfileForm profile={profile} setProfile={updateProfile} />
                    </div>
                  </div>
                )}

                {activeTab === 'security' && (
                  <ProfileSecurity />
                )}

                {activeTab === 'transactions' && (
                  <ProfileTransactions />
                )}
              </CardContent>
            </Card>
          </motion.div>
        </div>
      </div>
    </div>
  );
};

export default Profile;
