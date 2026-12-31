// A throwaway Alprax on this computer, for tests that open accounts and read emails:
//   node scripts/private-copy.mjs up      its database, sign-in and mailbox, and the app built for it
//   node scripts/private-copy.mjs down    removes all of it
// Needs Docker and the Supabase CLI (SUPABASE_CLI, or `supabase` on the path). The keys are
// the CLI's own for local use, and every email stays in its mailbox. Payments are off.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { settings } from './emails/emails.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), dir = `${root}.private-copy`;
const id = 'alprax-private-copy';
// Below 32768: Linux gives higher ones to outgoing connections, so they can be taken by chance.
export const ports = { api: 26321, db: 26322, mail: 26324, site: 26400 };
const site = `http://127.0.0.1:${ports.site}`;
const cli = (args, options) => execFileSync(process.env.SUPABASE_CLI || 'supabase', [...args, '--workdir', dir], { stdio: 'inherit', ...options });

function up() {
  const signIn = JSON.parse(readFileSync(`${root}supabase/fresh-project/sign-in-settings.json`, 'utf8'));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(`${dir}/supabase/emails`, { recursive: true });
  const template = {};
  for (const name of ['confirmation', 'recovery']) {
    writeFileSync(`${dir}/supabase/emails/${name}.html`, settings[`mailer_templates_${name}_content`]);
    template[name] = { subject: settings[`mailer_subjects_${name}`], content_path: `./supabase/emails/${name}.html` };
  }
  // The same sign-in rules as the live system, except that anyone may sign up here.
  writeFileSync(`${dir}/supabase/config.json`, JSON.stringify({
    project_id: id,
    api: { port: ports.api },
    db: { port: ports.db, major_version: 17, seed: { enabled: false } },
    local_smtp: { enabled: true, port: ports.mail },
    auth: {
      site_url: site, additional_redirect_urls: [`${site}/**`], enable_signup: true,
      minimum_password_length: signIn.password_min_length,
      rate_limit: { email_sent: 500, sign_in_sign_ups: 500, token_verifications: 500 },
      email: { enable_confirmations: !signIn.mailer_autoconfirm, max_frequency: '1s', otp_expiry: signIn.mailer_otp_exp, template },
      sms: { enable_confirmations: true }, // Off, it makes sign-up tell strangers which emails have an account.
      mfa: { totp: { enroll_enabled: true, verify_enabled: true } },
    },
  }, null, 2));
  cli(['start', '--exclude', 'realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor']);

  const sql = execFileSync('node', [`${root}supabase/fresh-project/build.mjs`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  execFileSync('docker', ['exec', '-i', `supabase_db_${id}`, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input: `${sql}\nupdate assistants.settings set open = true;`, stdio: ['pipe', 'ignore', 'inherit'] });

  const keys = JSON.parse(cli(['status', '--output', 'json'], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }));
  writeFileSync(`${dir}/service-key`, keys.SERVICE_ROLE_KEY); // For the assistants' server, which the test runs itself.
  execFileSync('npx', ['vite', 'build', '--outDir', `${dir}/dist`, '--emptyOutDir'], { cwd: root, stdio: 'inherit', env: { ...process.env,
    VITE_SUPABASE_URL: `http://127.0.0.1:${ports.api}`, VITE_SUPABASE_PUBLISHABLE_KEY: keys.ANON_KEY, VITE_SUPABASE_PROJECT_ID: 'local', VITE_ASSISTANTS_SITE: site } });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'up') up();
  else if (process.argv[2] === 'down') { cli(['stop', '--no-backup']); rmSync(dir, { recursive: true, force: true }); }
  else throw new Error('Say up or down');
}
