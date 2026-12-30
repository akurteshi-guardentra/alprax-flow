import { supabase } from '@/integrations/supabase/client';

/**
 * Home, Get money and the scenery read the name and country from the sign-in, and the emails their language.
 * Anyone can change these about themselves, so nothing may use them to decide what a person is allowed to do.
 */
export async function updateShownProfile({ fullName, country, language }: { fullName?: string; country?: string; language?: string }): Promise<void> {
  const words = fullName?.slice(0, 100).trim().split(/\s+/).filter(Boolean) ?? [];
  const last = words.length > 1 ? words[words.length - 1] : '';
  const data = {
    ...(words.length > 0 ? { first_name: words.slice(0, words.length > 1 ? -1 : 1).join(' '), last_name: last } : {}),
    ...(country ? { country } : {}), ...(language ? { language } : {}),
  };
  if (Object.keys(data).length === 0) return;
  const { error } = await supabase.auth.updateUser({ data });
  if (error) throw new Error('Shown profile update unavailable');
}

/** The name and country given at sign-up, for whichever of the two the profile doesn't have yet. */
export function givenAtSignUp(details: Record<string, unknown> | undefined, profile: { full_name?: string | null; country?: string | null }): { full_name?: string; country?: string } {
  const said = (key: string) => { const value = details?.[key]; return typeof value === 'string' ? value.trim().slice(0, 100) : ''; };
  const name = [said('first_name'), said('last_name')].filter(Boolean).join(' '), country = said('country');
  return { ...(!profile.full_name?.trim() && name ? { full_name: name } : {}), ...(!profile.country && country ? { country } : {}) };
}
