import { useAuth } from "@/contexts/AuthContext";

import { User, Camera, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Profile } from "@/types/profile";
import { useState, useRef, useMemo, useLayoutEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { useOptimizedAnimations } from "@/hooks/use-optimized-animations";
import { useNetworkAwareLoading } from "@/hooks/use-network-aware-loading";
import { useDataSaverMode } from "@/hooks/use-data-saver";
import { t } from "@/lib/language";

interface ProfileAvatarProps {
  profile: Profile | null;
}

export const ProfileAvatar = ({ profile }: ProfileAvatarProps) => {
  const [uploading, setUploading] = useState(false);
  const { user, loading: authLoading } = useAuth();
  const ownerId = !authLoading ? user?.id : undefined;
  const profileId = profile?.id;
  const scope = useMemo(() => ({ ownerId, profileId }), [ownerId, profileId]);
  const committed = useRef<typeof scope | null>(null);
  const pending = useRef<object | null>(null);
  const [uploaded, setUploaded] = useState<{ scope: typeof scope; url: string | null } | null>(null);
  const ownsProfile = !!ownerId && ownerId === profileId;
  const current = () => ownsProfile && committed.current === scope;
  useLayoutEffect(() => {
    committed.current = scope;
    pending.current = null;
    setUploading(false);
    return () => { committed.current = null; pending.current = null; };
  }, [scope]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { shouldAnimate, getTransition } = useOptimizedAnimations();
  const { isDataSaverEnabled, isLowEndDevice } = useDataSaverMode();
  const { networkStatus } = useNetworkAwareLoading();

  // Determine image size based on network status and data saver mode
  const getImageQuality = (): string => {
    if (isDataSaverEnabled || networkStatus === 'poor') return 'low';
    if (isLowEndDevice) return 'medium';
    return 'high';
  };

  // Create optimized avatar URL with quality parameters
  const getOptimizedAvatarUrl = (url: string | null): string | null => {
    if (!url) return null;
    
    // If using Supabase storage, we can append quality params
    if (url.includes('supabase')) {
      const quality = getImageQuality();
      const qualityParam = quality === 'low' ? 'quality=40' : 
                         quality === 'medium' ? 'quality=70' : '';
      
      if (qualityParam && !url.includes('?')) {
        return `${url}?${qualityParam}`;
      }
    }
    return url;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!current() || pending.current) return;
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const maxSizeMB = isDataSaverEnabled ? 1 : 2;
    if (file.size > maxSizeMB * 1024 * 1024) {
      toast.error(t('Avatar image must be less than {size}MB', { size: maxSizeMB }));
      return;
    }
    const extensions: Record<string, string> = {
      'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/gif': 'gif',
    };
    const extension = Object.prototype.hasOwnProperty.call(extensions, file.type) ? extensions[file.type] : undefined;
    if (!extension) {
      toast.error(t('Only JPEG, PNG and GIF formats are supported'));
      return;
    }
    const operation = {};
    pending.current = operation;
    setUploading(true);
    try {
      const { data: { user: verifiedUser }, error: authError } = await supabase.auth.getUser();
      if (!current()) return;
      if (authError || verifiedUser?.id !== ownerId) throw new Error('Avatar owner unavailable');
      const filePath = `avatars/${ownerId}/${Date.now()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from('profile').upload(filePath, file);
      if (!current()) return;
      if (uploadError) throw new Error('Avatar upload unavailable');
      const { data: urlData } = supabase.storage.from('profile').getPublicUrl(filePath);
      if (!urlData.publicUrl) throw new Error('Avatar URL unavailable');
      const { data: { user: updateUser }, error: updateAuthError } = await supabase.auth.getUser();
      if (!current()) return;
      if (updateAuthError || updateUser?.id !== ownerId) throw new Error('Avatar owner changed');
      const { data, error } = await supabase.from('profiles')
        .update({ avatar_url: urlData.publicUrl }).eq('id', ownerId).select('id').maybeSingle();
      if (!current()) return;
      if (error || data?.id !== ownerId) throw new Error('Avatar profile update unavailable');
      setUploaded({ scope, url: urlData.publicUrl });
      toast.success(t('Avatar updated successfully!'));
    } catch {
      if (current()) {
        console.error('Avatar update failed');
        toast.error(t('Failed to upload avatar'));
      }
    } finally {
      if (current() && pending.current === operation) {
        pending.current = null;
        setUploading(false);
      }
    }
  };

  const triggerFileInput = () => {
    if (current() && !pending.current && fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  // Optimized display avatar or fallback
  const avatarUrl = uploaded?.scope === scope ? uploaded.url : profile?.avatar_url ?? null;
  const optimizedAvatarUrl = getOptimizedAvatarUrl(ownsProfile ? avatarUrl : null);
  if (!ownsProfile) return <p role="status">{authLoading ? t('Loading avatar...') : t('Avatar unavailable for this account.')}</p>;

  return (
    <div className="ax-rest ax-portrait mb-5 flex justify-center">
      <motion.div 
        className="relative"
        initial={shouldAnimate ? { scale: 0.9, opacity: 0 } : undefined}
        animate={{ scale: 1, opacity: 1 }}
        transition={getTransition({ type: 'spring', stiffness: 300, damping: 25 })}
      >
        <div 
          className={`${isLowEndDevice ? 'w-20 h-20' : 'w-24 h-24'} rounded-full bg-app-soft flex items-center justify-center overflow-hidden`}
        >
          {optimizedAvatarUrl ? (
            <img 
              src={optimizedAvatarUrl} 
              alt={t('Profile')} 
              className="w-full h-full object-cover"
              loading="lazy"
              onError={() => { if (current()) setUploaded({ scope, url: null }); }}
            />
          ) : (
            <User className={`${isLowEndDevice ? 'h-10 w-10' : 'h-12 w-12'} text-app-muted`} />
          )}
        </div>
        
        <input
          type="file"
          aria-label={t('Upload avatar')}
          ref={fileInputRef}
          className="hidden"
          accept="image/jpeg,image/png,image/gif"
          onChange={handleFileChange}
        />
        
        <Button 
          size="icon"
          aria-label={t('Choose avatar')}
          className="absolute -bottom-1 -right-3 h-11 w-11 rounded-full bg-app-accent text-white hover:bg-app-accent"
          onClick={triggerFileInput}
          disabled={uploading}
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Camera className="h-4 w-4" />
          )}
        </Button>
      </motion.div>
    </div>
  );
};
