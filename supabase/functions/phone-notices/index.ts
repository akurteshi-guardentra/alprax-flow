import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { tell, webPublicKey, type Device } from '../_shared/phone-notices.ts';

const reply = (status: number, body: object) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

// Two callers. A browser reads our public key, which is no secret. The database asks to
// send a notice, and shows a ticket that works once: see 20261230210000_phone_notices.sql.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return reply(405, { error: 'Not allowed' });
  try {
    const path = new URL(req.url).pathname, web = Deno.env.get('PUSH_WEB_KEY');
    if (path.endsWith('/phone-notices/key')) return web ? reply(200, { key: webPublicKey(web) }) : reply(503, { error: 'Not set up' });
    if (!path.endsWith('/phone-notices/send')) return reply(404, { error: 'Not found' });

    const ticket = (await req.json().catch(() => null))?.ticket;
    if (typeof ticket !== 'string' || !/^[0-9a-f-]{72}$/.test(ticket)) return reply(401, { error: 'Unauthorized' });
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: notice, error } = await admin.rpc('phone_notice_take', { p_ticket: ticket });
    if (error) return reply(503, { error: 'Unavailable' });
    if (!notice) return reply(401, { error: 'Unauthorized' });

    const devices: Device[] = notice.devices;
    const results = await tell(notice.id, notice.kind, devices, {
      web, contact: Deno.env.get('ALPRAX_ALLOWED_ORIGINS')?.split(',')[0],
      android: Deno.env.get('PUSH_ANDROID_ACCOUNT'),
      appleKey: Deno.env.get('PUSH_APPLE_KEY'), appleKeyId: Deno.env.get('PUSH_APPLE_KEY_ID'), appleTeamId: Deno.env.get('PUSH_APPLE_TEAM_ID'),
    });
    const those = (result: string) => devices.filter((_, index) => results[index] === result);
    for (const { channel } of those('refused')) console.error(`phone-notices: ${channel} refused`);
    const { error: doneError } = await admin.rpc('phone_notice_done', {
      p_notice: notice.id, p_again: those('again').map(device => device.session), p_gone: those('gone').map(device => device.address),
    });
    return doneError ? reply(503, { error: 'Unavailable' }) : reply(200, { sent: those('sent').length });
  } catch (error) {
    console.error('phone-notices failed:', error instanceof Error ? error.message : 'unknown');
    return reply(500, { error: 'Internal error' });
  }
});
