// Entry point of the stellar-payments Edge Function (Deno). `npm run build:functions`
// bundles it into supabase/functions/stellar-payments/index.js for deployment.
import { createClient } from '@supabase/supabase-js';
import { createStellarPaymentsServer } from './payments-server';
import { OWNERSHIP_HOME_DOMAIN } from './ownership-domain';

declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (request: Request) => Promise<Response>): void };

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const url = required('SUPABASE_URL');
const admin = createClient(url, required('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(createStellarPaymentsServer({
  auth: admin,
  rpc: async (name, args) => {
    const { data, error } = await admin.rpc(`stellar_${name}`, args);
    return { data, error };
  },
  authSecret: required('STELLAR_AUTH_SECRET'),
  treasurySecret: required('STELLAR_TREASURY_SECRET'),
  homeDomain: OWNERSHIP_HOME_DOMAIN,
  webAuthDomain: new URL(url).host,
  allowedOrigins: required('ALPRAX_ALLOWED_ORIGINS').split(',').map(origin => origin.trim()),
}));
