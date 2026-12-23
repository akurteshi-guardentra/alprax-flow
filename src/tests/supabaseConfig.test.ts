import { describe, expect, it } from 'vitest';
import { readSupabaseConfig } from '@/config/supabase';

describe('Supabase environment configuration', () => {
  it('uses exactly the project the build was given', () => {
    expect(readSupabaseConfig({ VITE_SUPABASE_URL: ' https://dev.invalid ', VITE_SUPABASE_PUBLISHABLE_KEY: 'dev-key' }))
      .toEqual({ url: 'https://dev.invalid', publishableKey: 'dev-key' });
  });
  it.each([
    {},
    { VITE_SUPABASE_URL: 'https://dev.invalid' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'dev-key' },
    { VITE_SUPABASE_URL: ' ', VITE_SUPABASE_PUBLISHABLE_KEY: 'dev-key' },
  ])('fails instead of falling back to another project: %j', env => {
    expect(() => readSupabaseConfig(env)).toThrow('Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY');
  });
});
