import type { SupabaseClient, Session } from '@supabase/supabase-js';

/** Operation-scoped authorization. Never expose session tokens to the journal. */
export async function captureWalletSession(auth: SupabaseClient['auth'], expectedOwner: string) {
  let stale = false;
  let token = '';
  let refresh = '';
  let expiry = 0;
  const matches = (session: Session | null) => !!session && session.user.id === expectedOwner
    && session.access_token === token && session.refresh_token === refresh;
  const assertCurrentOwner = () => {
    if (stale || !token || Date.now() >= expiry * 1000) throw new Error('Wallet session changed');
  };
  const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
    if (!token && event === 'INITIAL_SESSION') return;
    if (!matches(session) || event === 'SIGNED_OUT') stale = true;
  });
  const close = () => { stale = true; token = ''; refresh = ''; subscription.unsubscribe(); };
  try {
    const initial = await auth.getSession();
    const session = initial.data.session;
    if (stale || initial.error || !expectedOwner || session?.user.id !== expectedOwner
      || !session.access_token || !session.refresh_token || !Number.isFinite(session.expires_at)) {
      throw new Error('Wallet authentication unavailable');
    }
    token = session.access_token;
    refresh = session.refresh_token;
    expiry = session.expires_at!;
    assertCurrentOwner();
    // getSession alone is not proof of authenticated identity.
    const verified = await auth.getUser(token);
    assertCurrentOwner();
    if (verified.error || verified.data.user?.id !== expectedOwner) throw new Error('Wallet owner verification failed');
    const assertOwner = async () => {
      assertCurrentOwner();
      const current = await auth.getSession();
      assertCurrentOwner();
      if (current.error || !matches(current.data.session)) {
        stale = true;
        throw new Error('Wallet session changed');
      }
    };
    await assertOwner();
    // Only trusted request composition may read this; never persist or log it.
    const accessToken = () => { assertCurrentOwner(); return token; };
    return { assertOwner, assertCurrentOwner, accessToken, close };
  } catch {
    close();
    throw new Error('Wallet owner verification failed');
  }
}
