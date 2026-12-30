// Entry point of the real-money-test Edge Function (Deno). `npm run build:real-money` bundles
// it. Only .github/workflows/real-money-test.yml deploys it: see docs/REAL-MONEY-TEST.md.
import { createClient } from '@supabase/supabase-js';
import { REAL } from './network';
import { createRealMoneyServer } from './server';

declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (request: Request) => Promise<Response>): void };

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
const admin = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(createRealMoneyServer({
  network: REAL,
  auth: admin,
  rpc: async (name, args) => {
    const { data, error } = await admin.rpc(name, args);
    return { data, error };
  },
  treasurySecret: required('REAL_MONEY_TREASURY_SECRET'),
  walletSecret: required('REAL_MONEY_WALLET_SECRET'),
  allowedOrigins: required('ALPRAX_ALLOWED_ORIGINS').split(',').map(origin => origin.trim()),
}));
