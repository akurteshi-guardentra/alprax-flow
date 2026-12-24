import { createMcpHandler } from './handler.ts';

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

// Supabase sets both variables in every hosted function.
Deno.serve(createMcpHandler({
  supabaseUrl: required('SUPABASE_URL'),
  publishableKey: required('SUPABASE_ANON_KEY'),
}));
