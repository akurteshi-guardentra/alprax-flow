import { connectDatabase, readBalance } from './database.ts';
import { createAssistantHandler } from './handler.ts';

declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (request: Request) => Promise<Response>): void };

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

// Supabase sets the first and second in every function. The workflow sets the others.
const supabaseUrl = required('SUPABASE_URL');
const issuer = required('ALPRAX_EURO_ISSUER');
Deno.serve(createAssistantHandler({
  supabaseUrl,
  site: required('ALPRAX_ALLOWED_ORIGINS').split(',')[0].trim(),
  database: connectDatabase(supabaseUrl, required('SUPABASE_SERVICE_ROLE_KEY')),
  balance: address => readBalance(address, issuer),
}));
