import { attachPasswordRecovery } from './password-recovery-client';
// Supabase configuration originated from generation; preserve the manual recovery bootstrap below when regenerating.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/config/supabase';
import type { Database } from './types';


// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
// Subscribe immediately: React effects can miss initialization recovery events.
export const passwordRecovery = attachPasswordRecovery(supabase.auth, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
if (import.meta.hot) import.meta.hot.dispose(() => passwordRecovery.dispose());
