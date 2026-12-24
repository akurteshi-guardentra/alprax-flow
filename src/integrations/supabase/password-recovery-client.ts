import { createClient } from '@supabase/supabase-js';
import { createPasswordRecovery, type RecoveryAuthSource, type RecoveryClient } from '@/lib/auth/password-recovery';

/** The isolated SDK client never shares session storage or broadcasts with the app.
 * autoRefreshToken:false disables background refresh; SDK operations may still
 * refresh this captured principal on demand. Owner checks cover each operation.
 */
export function attachPasswordRecovery(source: RecoveryAuthSource, url: string, publishableKey: string) {
  return createPasswordRecovery(source, (): RecoveryClient => {
    let client: ReturnType<typeof createClient> | null = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
        storageKey: `alprax-recovery-${crypto.randomUUID()}` },
    });
    const initial = client;
    const ready = initial.auth.initialize().then(() => initial.auth.stopAutoRefresh());
    const ownerOf = (result: { data: { user: { id: string } | null }; error: unknown }) => {
      if (result.error || !result.data.user?.id) throw new Error('Recovery verification failed');
      return result.data.user.id;
    };
    return {
      async initialize(session) {
        await ready;
        if (!client) throw new Error('Recovery closed');
        return ownerOf(await client.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token }));
      },
      async getOwner() {
        if (!client) throw new Error('Recovery closed');
        return ownerOf(await client.auth.getUser());
      },
      async updatePassword(password) {
        if (!client) throw new Error('Recovery closed');
        return ownerOf(await client.auth.updateUser({ password }));
      },
      dispose() {
        const previous = client; client = null;
        if (previous) void ready.catch(() => {}).then(() => previous.auth.stopAutoRefresh()).catch(() => {});
      },
    };
  });
}
