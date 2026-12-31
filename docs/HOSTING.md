# Hosting

| Branch | Site | Supabase project | What runs |
| --- | --- | --- | --- |
| pull request | preview `pr-<number>` of `alprax-dev` | dev | checks, preview, smoke test |
| `develop` | `alprax-dev` | dev | checks, deploy, smoke test |
| `main` | `alprax-prod` | prod | checks, deploy, smoke test, sign-in code test, then a smoke test about every hour |

The app is a static site on Cloudflare Workers (`wrangler.jsonc`). Cloudflare
recommends this over Pages for new sites. `.github/workflows/hosting.yml` does
the deployment. The Cloudflare account ID is in `wrangler.jsonc`.

## Settings in GitHub

Repository, under Settings > Secrets and variables > Actions:

- Secret `CLOUDFLARE_API_TOKEN`
- Secrets `TEST_USER_1_PASSWORD` and `TEST_USER_2_PASSWORD`, for the payment test
- Variable `PROD_ENABLED`, set to `true` once prod's own Supabase project is ready
- Variable `PROD_URL`, the address of the prod site. This starts the hourly test.

Environment `prod`, under Settings > Environments:

- Secret `SUPABASE_PROD_ACCESS_TOKEN`, see "Prod backend"
- Secret `EMAIL_SERVICE_KEY`, see "Emails on prod"
- Secret `ALERT_WEBHOOK`, see "Outage check"

The address, id and publishable key of prod's Supabase project are public values
and stand in `hosting.yml`, so a prod build can't use dev's data. Never store a
Supabase service-role key in GitHub. Dev uses the project in `.env`.

`STELLAR_AUTH_KEY` in `hosting.yml` is the public key of the dev payment server.
It turns on sending test XLM on dev. Prod builds ignore it. If the server gets a
new key, change it there or set the variable in the `dev` environment.

Push `develop` first: previews need the `alprax-dev` site to exist.

In each Supabase project, set Authentication > URL Configuration to that site's
address, or email links and password resets will point to the wrong place.

## Dev backend

`.github/workflows/dev-backend.yml` adds the payment server, the person search and the
ID check to the dev Supabase project whenever their code changes on `develop`. It needs
the secret `SUPABASE_ACCESS_TOKEN`: a Supabase token limited to the dev project,
with read and write on Database, Edge Functions and Edge function secrets.
Without it, the workflow changes nothing. The first run printed the public
`STELLAR_AUTH_KEY` used in `hosting.yml`.

Notices to phones and browsers go through the function `phone-notices`. The first run makes its
secret `PUSH_WEB_KEY` and never shows it. Keep it: with a new one every browser has to turn notices
on again. Prod has neither the function nor `phone_notices.server`, so it sends none and hides the
switch. See "Notices while the app is closed" in [MOBILE.md](MOBILE.md).

## Prod backend

`.github/workflows/prod-backend.yml` builds prod's own Supabase project and keeps
it up to date. It runs before each prod site deployment, or by hand from `main`.
It refuses to run on the dev project.

1. **Database**, in one transaction, so a failure changes nothing:
   `supabase/fresh-project/baseline.sql` (the tables from before 24 December 2026,
   which the older migrations can't build), then every migration from
   `20261224210000` on that prod doesn't have yet, then the sign-in code rule for
   every table and the checks in `check.sql`.
2. **Sign-in settings** from `supabase/fresh-project/sign-in-settings.json`. Sign-ups
   are closed. Change them there, not in the dashboard.
3. **Functions**: the person search and the wallet key. Card payments, test
   payments and the ID check are not on prod.

`npm run test:fresh-project` builds the same database in a throwaway container
and checks who can read and write what. It needs Docker and runs in every check.

To set prod up, once:

1. The Supabase project "Alprax live" exists since 27 December 2026, in Frankfurt.
2. Create a Supabase access token limited to that project: read and write on
   Database, Auth config, Project settings and Edge Functions. Save it as
   `SUPABASE_PROD_ACCESS_TOKEN` in the GitHub environment `prod`, and limit the
   environment to the branch `main`.
3. Make a long random `WALLET_MASTER_KEY`, keep a copy in a password manager, and
   save it in Supabase under Edge Functions > Secrets. Use a different one from
   dev. If it is lost or changed, no saved wallet can be opened again. It can be
   replaced, but only as described under "Wallet keys".
4. Set `PROD_ENABLED` to `true`, then merge `develop` into `main`.
5. Once the site is up, set `PROD_URL` to start the hourly test.

Before the first tester: the email service (see "Emails on prod") and daily backups,
which the free plan doesn't have.

### Emails on prod

The texts come from `scripts/emails`. Supabase's own service only writes to the project's
team, so prod needs an outside one. Its settings are in
`supabase/fresh-project/email-service.json`. To switch it on:

1. In the email service, add the domain that Alprax writes from, and its DNS records.
2. Put the sender address in `smtp_admin_email`.
3. Save the service's key as the secret `EMAIL_SERVICE_KEY` in the environment `prod`.
4. Run "Prod backend" from `main`. Without the key it changes nothing:
   on the free plan Supabase refuses our own texts until an outside service sends them.

### Wallet keys

Each person has a random wallet key. `wallet_keys.keys` stores it only in locked form, and
only the function `wallet-encryption-key` holds the lock keys, as Edge Function secrets:
`WALLET_MASTER_KEY` is lock key 1, `WALLET_LOCK_KEY_2` is lock key 2, and so on. The newest
one is used. Wallets from before 30 December 2026 keep the key they had, stored the same way.

To replace the lock key, for example because someone may have seen it:

1. Make a random secret of at least 32 characters and keep a copy in a password manager.
2. Save it in Supabase under Edge Functions > Secrets with the next number, such as
   `WALLET_LOCK_KEY_2`. Keep the older ones.
3. Each time somebody opens a wallet, up to 20 others move to the new lock key too. In the
   SQL editor, `select public.wallet_keys_waiting(2, 20)` shows who still has to move.
4. Remove the older secret only when that answers `[]`. Keep its copy as long as you keep
   database backups from before.

This protects against a lock key that leaks, not against someone who already has both the
lock key and a copy of the database: then the money has to move to new wallets.

- A changed or missing lock key makes the function stop, so that nothing gets locked with it.
- Emergency stop: `update wallet_keys.settings set open = false;` hands out no more keys, so
  nobody can sign a payment. `true` opens it again.
- `wallet_keys.openings` shows whose key was handed out, and when, for 90 days.
- Never go back to the function from before 30 December 2026: it can't open newer wallets.

### New migrations

- Name them `<14-digit time>_<name>.sql`, later than the newest one. Never edit one
  that prod already has.
- A new Supabase project grants nothing by itself. For a table in `public`, turn on
  row level security and grant each role what it needs, also `service_role`.
- Signed-out visitors (`anon`) can use no table and no function in `public`. Every deploy
  closes what was added since, and stops if something stays open. Still revoke new
  functions from `PUBLIC, anon` in the migration that adds them.
- The whole build is one transaction: no `CREATE INDEX CONCURRENTLY`.
- Nothing may name the dev project or hold a key. Read such values from the Vault.

## ID check

`/kyc` on dev opens Didit's page in test mode. Prod builds leave it closed. Test
results stay in the `identity_checks` schema and never mark a profile as verified.
A live Didit key is refused, and live results can't be stored without a new migration.

In Didit (business.didit.me), in the **Sandbox** application:

1. Publish a workflow with ID, liveness, face match, phone, proof of address and AML
   screening, and copy its ID. AML matches must go to review. An approval from a workflow
   that misses one of these stays at "checking".
2. Create an API key.
3. Under Developers > Webhooks, add
   `https://<project>.supabase.co/functions/v1/identity-check/result`
   with version v3 and the event `status.updated`, and copy its secret.

In Supabase, under Edge Functions > Secrets, save them as `DIDIT_WORKFLOW_ID`,
`DIDIT_API_KEY` and `DIDIT_WEBHOOK_SECRET`. Until all three exist, `/kyc` says that
ID checks aren't open. People are told which part failed, but never that
they matched a sanctions or political-exposure list. Never use real documents in test mode: Didit stores the photos.

## Who can send, and payment monitoring

The database refuses a new payment until the sender's newest finished ID check has passed
(`stellar_payments.refusal`). The payment test's accounts can't pass a real check, so they are
listed in `identity_checks.test_accounts`, which counts only on Stellar's testnet.

On the dev site nobody needs a check: `identity_checks.settings.needed_on_testnet` is off there, so that
testers don't have to show an ID or their face. To try the check again, switch it on in Supabase's SQL
editor and build the site with `VITE_ENABLE_TEST_ID_CHECK=true`. Real money always needs a passed check.

Every payment is compared with the rules in `stellar_payments.rules` when it is recorded. A match
makes an alert on `/review-payments` and stops nothing by itself. A reviewer can pause the person's
sending, and must give a reason. The limits are starting values, not legal advice. The rules see
only payments made through Alprax. Never tell a person that their payments are being reviewed.

A reviewer signs in with an authenticator code and is added by hand in Supabase's SQL editor:

```sql
insert into stellar_payments.reviewers (owner) select id from auth.users where email = '<their email>';
```

## Smoke test

`e2e/smoke.spec.ts` only reads, so it is safe on prod.

- Local build: `npm run build && npm run test:e2e`
- A deployed site: `SMOKE_URL=https://... npm run test:e2e`
- Accounts, emails, new password and accessibility, on a throwaway system on this computer (needs Docker and the Supabase CLI):
  `node scripts/private-copy.mjs up && npm run test:account`, then `node scripts/private-copy.mjs down`

Checks tagged `@hosted` need the real backend and run only against a deployed site.

On prod, `hosting.yml` also runs `e2e/sign-in-code.spec.ts`. Prod has no test user, so
`scripts/verify/live-account.mjs` adds one just before and removes it right after.

## Outage check

`watch/` is a small Cloudflare Worker that checks the prod site, sign-in, the database and
the wallet server every five minutes. After two bad checks in a row it sends one message to
`ALERT_WEBHOOK` (Slack's format), a reminder every six hours, and one when all is well again.
Its address, `alprax-watch`, shows the last result. `.github/workflows/watch.yml` deploys it and sends a test alert.

GitHub skips many of the times of the hourly smoke test, so don't rely on that one alone. It
does fail when the outage check itself has stopped. Both would miss an outage of all of
Cloudflare until GitHub's next run.

## Payment test

`e2e/payment.spec.ts` signs in as our two test users and sends free test XLM.
It runs after every deploy to dev, never on previews or prod, and is skipped
while the two passwords are not saved. If an earlier run was cut off, it waits
up to 7 minutes for that payment to expire.

## Security alerts

`20261227160000_security_watch.sql` checks for unusual activity every five minutes. It is
not applied by a workflow: apply it once to each Supabase project, after the migrations it
names, or let a new project add it by itself. Then save a Slack incoming webhook in that project's Vault as
`security_alert_webhook`. To try it, set a limit in `security_watch.limits` to 1 for a moment.
