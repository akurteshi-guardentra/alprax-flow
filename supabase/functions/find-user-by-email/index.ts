import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { parsePersonSearch } from '../_shared/person-search.ts';
import { secondStepMissing } from '../_shared/second-step.ts';

const reply = (status: number, body: object) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const token = /^Bearer (\S+)$/.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!token) return reply(401, { error: 'Missing authorization' });
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: caller, error: callerError } = await admin.auth.getUser(token);
    if (callerError || !caller?.user) return reply(401, { error: 'Unauthorized' });
    if (secondStepMissing(token, caller.user)) return reply(403, { error: 'Finish signing in with your code first' });

    const search = parsePersonSearch(await req.json().catch(() => null));
    if (!search) return reply(400, { error: 'Invalid search' });
    const { data, error } = await admin.rpc('find_person', {
      p_caller: caller.user.id, p_kind: search.kind, p_value: search.value,
    });
    if (error?.code === 'PT429') return reply(429, { error: 'Too many searches. Try again later.' });
    // A failure must not look like "nobody found".
    if (error || !Array.isArray(data)) return reply(503, { error: 'Search unavailable' });
    return reply(200, { data });
  } catch {
    return reply(500, { error: 'Internal error' });
  }
});
