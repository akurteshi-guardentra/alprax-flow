// Puts the emails into a Supabase project: node scripts/emails/apply.mjs
// Needs SUPABASE_PROJECT and SUPABASE_ACCESS_TOKEN (Auth settings: read and write).
import { fileURLToPath } from 'node:url';
import { settings } from './emails.mjs';

/** The settings that differ from what the project has now. */
export const changes = now => Object.fromEntries(Object.entries(settings).filter(([name, value]) => now[name] !== value));

export async function apply({ project, token, send = fetch, log = console.log }) {
  if (!/^[a-z]{20}$/.test(project ?? '') || !token) throw new Error('SUPABASE_PROJECT and SUPABASE_ACCESS_TOKEN are needed');
  const ask = async (method, body) => {
    const response = await send(`https://api.supabase.com/v1/projects/${project}/config/auth`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    // The answer can hold other settings, so it is never printed.
    if (response.status === 401 || response.status === 403) throw new Error(`Supabase refused (${response.status}): the access token may not ${method === 'GET' ? 'read' : 'change'} the Auth settings`);
    if (!response.ok) throw new Error(`Supabase answered ${response.status} to ${method}`);
    return response.json();
  };
  const now = await ask('GET'), wanted = changes(now), names = Object.keys(wanted);
  if (names.length === 0) return log('The emails are already up to date');
  // Kept in the log, so they can be put back.
  for (const name of names) log(`Before: ${JSON.stringify({ [name]: now[name] ?? null })}`);
  await ask('PATCH', wanted);
  const left = Object.keys(changes(await ask('GET')));
  if (left.length > 0) throw new Error(`Not kept: ${left.join(', ')}`);
  log(`Changed ${names.length} email settings`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await apply({ project: process.env.SUPABASE_PROJECT, token: process.env.SUPABASE_ACCESS_TOKEN });
