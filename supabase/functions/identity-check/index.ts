import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { askAnswer, isSigned, openCheck, readNews } from '../_shared/identity-check.ts';
import { secondStepMissing } from '../_shared/second-step.ts';

const maxMessage = 1_000_000;
const reply = (status: number, body: object) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const database = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

/** A signed-in person asks for the page where they show their ID. */
async function start(req: Request) {
  const token = /^Bearer (\S+)$/.exec(req.headers.get('Authorization') ?? '')?.[1];
  if (!token) return reply(401, { error: 'Missing authorization' });
  const admin = database();
  const { data: caller, error: callerError } = await admin.auth.getUser(token);
  if (callerError || !caller?.user) return reply(401, { error: 'Unauthorized' });
  if (secondStepMissing(token, caller.user)) return reply(403, { error: 'Finish signing in with your code first' });

  const apiKey = Deno.env.get('DIDIT_API_KEY');
  const workflow = Deno.env.get('DIDIT_WORKFLOW_ID');
  const site = Deno.env.get('ALPRAX_ALLOWED_ORIGINS')?.split(',')[0].trim();
  // Without the secret no result could ever arrive, so nobody should start.
  if (!apiKey || !workflow || !site || !Deno.env.get('DIDIT_WEBHOOK_SECRET')) return reply(200, { closed: true });

  const { data: needed, error: neededError } = await admin.rpc('identity_check_needed');
  if (neededError) return reply(503, { error: 'ID check unavailable' });
  if (!needed) return reply(200, { closed: true });

  const owner = caller.user.id;
  const { data: allowed, error } = await admin.rpc('identity_check_attempt', { p_owner: owner });
  if (error) return reply(503, { error: 'ID check unavailable' });
  if (!allowed) return reply(429, { error: 'Too many tries. Try again tomorrow.' });
  const check = await openCheck({ apiKey, workflow, returnTo: `${site}/kyc` }, owner);
  const { data: kept, error: keepError } = await admin.rpc('identity_check_started', { p_owner: owner, p_session: check.session });
  if (keepError || !kept) return reply(503, { error: 'ID check unavailable' });
  return reply(200, { url: check.url });
}

/**
 * The provider reports news. Its signature is the only proof that it is real.
 * The message itself is never logged, because it holds personal details.
 */
async function result(req: Request) {
  if (Number(req.headers.get('Content-Length') ?? 0) > maxMessage) return reply(413, { error: 'Too large' });
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.length > maxMessage) return reply(413, { error: 'Too large' });
  const signed = await isSigned(body, req.headers.get('X-Signature'), Deno.env.get('DIDIT_WEBHOOK_SECRET') ?? '');
  if (!signed) return reply(401, { error: 'Invalid signature' });
  const news = readNews(JSON.parse(new TextDecoder().decode(body)));
  if (!news) return reply(200, { kept: false });
  // Taken before asking, so that of two answers the later question wins.
  const at = new Date().toISOString();
  const answer = await askAnswer(Deno.env.get('DIDIT_API_KEY') ?? '', news);
  if (!answer) return reply(200, { kept: false });
  const { data, error } = await database().rpc('identity_check_result', {
    p_owner: news.owner, p_session: news.session, p_state: answer.state, p_at: at, p_problems: answer.problems,
  });
  // A 5xx answer makes the provider send it again.
  if (error) return reply(503, { error: 'Not kept' });
  return reply(200, { kept: data === true });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return reply(405, { error: 'Not allowed' });
  try {
    const path = new URL(req.url).pathname;
    if (path.endsWith('/identity-check/start')) return await start(req);
    if (path.endsWith('/identity-check/result')) return await result(req);
    return reply(404, { error: 'Not found' });
  } catch (error) {
    console.error('identity-check failed:', error instanceof Error ? error.message : 'unknown');
    return reply(500, { error: 'Internal error' });
  }
});
