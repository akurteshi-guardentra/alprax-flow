import { createClient } from '@supabase/supabase-js';
import { authenticatorFactorId, needsSecondStep } from '@/lib/auth/second-step';
import { isRecoveryCode, signInWithRecoveryCode } from '@/lib/auth/recovery-code';
import { createPasswordRecovery, PasswordRefused, type RecoveryAuthSource, type RecoveryClient } from '@/lib/auth/password-recovery';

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
    const sessionOf = async () => {
      if (!client) throw new Error('Recovery closed');
      const { data, error } = await client.auth.getSession();
      if (error || !data.session) throw new Error('Recovery verification failed');
      return data.session;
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
      async needsCode() {
        return needsSecondStep(await sessionOf());
      },
      async verifyCode(code) {
        if (client && isRecoveryCode(code)) return await signInWithRecoveryCode(client, code) === 'right';
        const factorId = authenticatorFactorId(await sessionOf());
        if (!client || !factorId) throw new Error('Recovery verification failed');
        const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
        return !error;
      },
      async updatePassword(password) {
        if (!client) throw new Error('Recovery closed');
        const result = await client.auth.updateUser({ password });
        if (result.error?.code === 'weak_password' || result.error?.code === 'same_password') throw new PasswordRefused();
        return ownerOf(result);
      },
      dispose() {
        const previous = client; client = null;
        if (previous) void ready.catch(() => {}).then(() => previous.auth.stopAutoRefresh()).catch(() => {});
      },
    };
  });
}
