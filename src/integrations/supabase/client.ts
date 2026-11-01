import { attachPasswordRecovery } from './password-recovery-client';
// Supabase configuration originated from generation; preserve the manual recovery bootstrap below when regenerating.
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';

const SUPABASE_URL = "https://vixpxmvsndusngxdmjuv.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZpeHB4bXZzbmR1c25neGRtanV2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Mzg2ODI4NjYsImV4cCI6MjA1NDI1ODg2Nn0.P4isRrXOmEkgcSAoI4iQFxKm0eX6Bk0Lk7hBlTyXsyI";

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
// Subscribe immediately: React effects can miss initialization recovery events.
export const passwordRecovery = attachPasswordRecovery(supabase.auth, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
if (import.meta.hot) import.meta.hot.dispose(() => passwordRecovery.dispose());
