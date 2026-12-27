import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { hashRecoveryCode, newRecoveryCode, readRecoveryCode } from '../_shared/recovery-code.ts';
import { secondStepMissing } from '../_shared/second-step.ts';

const reply = (status: number, body: object) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return reply(405, { error: 'Not allowed' });
  try {
    const token = /^Bearer (\S+)$/.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!token) return reply(401, { error: 'Missing authorization' });
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: caller, error: callerError } = await admin.auth.getUser(token);
    if (callerError || !caller?.user) return reply(401, { error: 'Unauthorized' });
    const owner = caller.user.id;
    const path = new URL(req.url).pathname;

    // A new code. The answer is the only time anyone can see it.
    if (path.endsWith('/sign-in-recovery/new')) {
      if (secondStepMissing(token, caller.user)) return reply(403, { error: 'Finish signing in with your code first' });
      const code = newRecoveryCode();
      const { error } = await admin.rpc('recovery_code_keep', { p_owner: owner, p_hash: await hashRecoveryCode(code) });
      return error ? reply(503, { error: 'Recovery unavailable' }) : reply(200, { code });
    }

    // Takes the lost app off the account. The caller has shown the password (or
    // the reset link) to get this token, and now also shows the recovery code.
    if (path.endsWith('/sign-in-recovery/use')) {
      // Nothing to take off, for example because our last answer got lost.
      if (!caller.user.factors?.some(factor => factor.status === 'verified')) return reply(200, { result: 'right' });
      const code = readRecoveryCode((await req.json().catch(() => null))?.code);
      if (!code) return reply(200, { result: 'wrong' });
      const hash = await hashRecoveryCode(code);
      const { data: result, error } = await admin.rpc('recovery_code_check', { p_owner: owner, p_hash: hash });
      if (error) return reply(503, { error: 'Recovery unavailable' });
      if (result !== 'right') return reply(200, { result: result === 'too_many' ? 'too_many' : 'wrong' });

      // The lost phone may still be signed in, so end that first.
      const { error: othersError } = await admin.auth.admin.signOut(token, 'others');
      if (othersError) return reply(503, { error: 'Recovery unavailable' });
      for (const factor of caller.user.factors ?? []) {
        const { error: removeError } = await admin.auth.admin.mfa.deleteFactor({ userId: owner, id: factor.id });
        if (removeError) return reply(503, { error: 'Recovery unavailable' });
      }
      const { error: usedError } = await admin.rpc('recovery_code_used', { p_owner: owner, p_hash: hash });
      // Already in. An old code opens nothing once the app is gone, and a new one replaces it.
      if (usedError) console.error('sign-in-recovery: the used code was not removed');
      return reply(200, { result: 'right' });
    }
    return reply(404, { error: 'Not found' });
  } catch (error) {
    console.error('sign-in-recovery failed:', error instanceof Error ? error.message : 'unknown');
    return reply(500, { error: 'Internal error' });
  }
});
