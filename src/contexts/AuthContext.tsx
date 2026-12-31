
import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { assistantsSite, disconnectAssistant } from '@/lib/assistants';
import { supabase } from '@/integrations/supabase/client';
import { t } from '@/lib/language';
import { forgetPhoneNotices } from '@/lib/phone-notices';
import { toast } from 'sonner';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  /** Ends the session on this device, or on every device the person is signed in on. */
  signOut: (everywhere?: boolean) => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const lifecycle = useRef({ mounted: false, version: 0 });

  useEffect(() => {
    let active = true;
    const state = lifecycle.current;
    state.mounted = true;
    const initialVersion = ++state.version;
    const current = () => active && state.mounted && state.version === initialVersion;
    // Set up auth state listener
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (!active || !state.mounted) return;
        state.version++;
        setSession(session);
        setUser(session?.user ?? null);
        setLoading(false);

        // No toast on SIGNED_IN: it also fires on every reload and tab focus.
        if (event === 'SIGNED_OUT') {
          toast.info(t('You have been signed out'));
          void forgetPhoneNotices();
        } else if (event === 'TOKEN_REFRESHED') {
          console.log('Token refreshed successfully');
        }
      }
    );

    // Get initial session with error handling
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (!current()) return;
      if (error) {
        console.error('Session lookup failed');
        setSession(null);
        setUser(null);
      } else {
        setSession(session);
        setUser(session?.user ?? null);
      }
      setLoading(false);
    }).catch((error) => {
      if (!current()) return;
      console.error('Session lookup failed');
      setSession(null);
      setUser(null);
      setLoading(false);
    });

    return () => {
      active = false;
      state.mounted = false;
      state.version++;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async (everywhere = false) => {
    if (!lifecycle.current.mounted) return;
    const version = ++lifecycle.current.version;
    try {
      // Everywhere means assistants too. They have keys of their own, which signing out doesn't end.
      if (everywhere && assistantsSite) await disconnectAssistant();
      const { error } = await supabase.auth.signOut({ scope: everywhere ? 'global' : 'local' });
      if (error) throw error;
      if (lifecycle.current.mounted && lifecycle.current.version === version) {
        setSession(null); setUser(null); setLoading(false);
      }
    } catch (error) {
      if (!lifecycle.current.mounted || lifecycle.current.version !== version) return;
      setLoading(false);
      console.error('Signout failed');
      toast.error(t('Failed to sign out'));
    }
  };

  const refreshSession = async () => {
    if (!lifecycle.current.mounted) return;
    const version = ++lifecycle.current.version;
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (!lifecycle.current.mounted || lifecycle.current.version !== version) return;
      if (error) throw error;
      
      setSession(data.session);
      setUser(data.session?.user ?? null);
      setLoading(false);
    } catch (error) {
      if (!lifecycle.current.mounted || lifecycle.current.version !== version) return;
      setLoading(false);
      console.error('Session refresh failed');
    }
  };

  return (
    <AuthContext.Provider value={{
      user,
      session,
      loading,
      signOut,
      refreshSession
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
