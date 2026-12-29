// Lets prod send its emails through an outside email service: node scripts/email-service.mjs
// Supabase's own service only writes to the project's team. Needs SUPABASE_PROJECT,
// SUPABASE_ACCESS_TOKEN (Auth settings: read and write) and EMAIL_SERVICE_KEY.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const saved = () => JSON.parse(readFileSync(new URL('../supabase/fresh-project/email-service.json', import.meta.url), 'utf8'));

export async function connect({ project, token, key, service = saved(), send = fetch, log = console.log }) {
  if (!key) return log('::notice::EMAIL_SERVICE_KEY is not set, so only the Supabase team gets emails');
  if (!/^[a-z]{20}$/.test(project ?? '') || !token) throw new Error('SUPABASE_PROJECT and SUPABASE_ACCESS_TOKEN are needed');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(service.smtp_admin_email ?? '')) throw new Error('smtp_admin_email in email-service.json must be the address that Alprax writes from');
  const response = await send(`https://api.supabase.com/v1/projects/${project}/config/auth`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...service, smtp_pass: key }),
  });
  // The answer holds private settings, so only names are printed.
  if (!response.ok) throw new Error(`Supabase answered ${response.status}`);
  const now = await response.json(), wrong = Object.keys(service).filter(name => String(now[name]) !== String(service[name]));
  if (wrong.length > 0) throw new Error(`Not kept: ${wrong.join(', ')}`);
  log(`Emails are sent from ${service.smtp_admin_email} through ${service.smtp_host}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await connect({ project: process.env.SUPABASE_PROJECT, token: process.env.SUPABASE_ACCESS_TOKEN, key: process.env.EMAIL_SERVICE_KEY });
