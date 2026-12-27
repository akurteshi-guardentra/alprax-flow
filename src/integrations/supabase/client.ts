import { attachPasswordRecovery } from './password-recovery-client';
// Supabase configuration originated from generation; preserve the manual recovery bootstrap below when regenerating.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/config/supabase';
import { isNativeApp } from '@/lib/native/platform';
import { createSecureSessionStorage } from '@/lib/native/session-storage';
import type { Database } from './types';


// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY,
  // The phone apps keep the sign-in in the phone's own safe, and never take one from a link (see lib/native/links.ts).
  isNativeApp() ? { auth: { storage: createSecureSessionStorage(), detectSessionInUrl: false } } : {});
// Subscribe immediately: React effects can miss initialization recovery events.
export const passwordRecovery = attachPasswordRecovery(supabase.auth, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
if (import.meta.hot) import.meta.hot.dispose(() => passwordRecovery.dispose());
