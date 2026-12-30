import { SUPABASE_URL } from '@/config/supabase';
import { supabase } from '@/integrations/supabase/client';
import { assistantName, assistantServer, whoseAddress, type Assistant } from '../../supabase/functions/_shared/assistants';

/** The dev site's address, and only in its builds: people can connect an AI assistant that reads. */
export function readAssistantsSite(env: { VITE_ASSISTANTS_SITE?: string }): string | null {
  const site = env.VITE_ASSISTANTS_SITE?.trim();
  return site && /^(https:\/\/[a-z0-9.-]+|http:\/\/127\.0\.0\.1:\d+)$/.test(site) ? site : null;
}
export const assistantsSite = readAssistantsSite(import.meta.env);

/** What a person pastes into their assistant. */
export const assistantAddress = assistantServer(SUPABASE_URL);

export interface AssistantRequest { who: Assistant; address: string; challenge: string; state: string | null }

/** Who asks, or null for a request that isn't exactly what we expect. Then nothing is sent anywhere. */
export function readRequest(search: string): AssistantRequest | null {
  const asked = new URLSearchParams(search);
  // Named twice, an answer could be about another one than the one we checked.
  if (new Set(asked.keys()).size !== [...asked.keys()].length) return null;
  const address = asked.get('redirect_uri') ?? '', challenge = asked.get('code_challenge') ?? '', who = whoseAddress(address);
  const resource = asked.get('resource');
  if (!who || asked.get('client_id') !== who || asked.get('response_type') !== 'code' || asked.get('code_challenge_method') !== 'S256'
    || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || (resource !== null && resource !== assistantAddress)) return null;
  return { who, address, challenge, state: asked.get('state') };
}

/** Where the person goes next: back to their assistant, with a code or a no. */
export function answerAddress({ address, state }: AssistantRequest, site: string, answer: { code: string } | { error: 'access_denied' }): string {
  const url = new URL(address);
  for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value);
  if (state !== null) url.searchParams.set('state', state);
  url.searchParams.set('iss', site);
  return url.href;
}

export interface ConnectedAssistant { assistant: Assistant; connected_at: string; used_at: string | null }

export async function readAssistants(): Promise<ConnectedAssistant[]> {
  const { data, error } = await supabase.rpc('my_assistants');
  if (error || !Array.isArray(data)) throw new Error('Assistants unavailable');
  return (data as unknown as ConnectedAssistant[]).filter(({ assistant }) => assistant in assistantName);
}

/** Without a name, all of them. */
export async function disconnectAssistant(assistant?: Assistant): Promise<void> {
  const { error } = await supabase.rpc('disconnect_assistant', assistant ? { p_assistant: assistant } : {});
  if (error) throw new Error('Assistant still connected');
}
