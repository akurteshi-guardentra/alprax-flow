# Hosting

| Branch | Site | Supabase project | What runs |
| --- | --- | --- | --- |
| pull request | preview `pr-<number>` of `alprax-dev` | dev | checks, preview, smoke test |
| `develop` | `alprax-dev` | dev | checks, deploy, smoke test |
| `main` | `alprax-prod` | prod | checks, deploy, smoke test, then a smoke test every hour |

The app is a static site on Cloudflare Workers (`wrangler.jsonc`). Cloudflare
recommends this over Pages for new sites. `.github/workflows/hosting.yml` does
the deployment. The Cloudflare account ID is in `wrangler.jsonc`.

## Settings in GitHub

Repository, under Settings > Secrets and variables > Actions:

- Secret `CLOUDFLARE_API_TOKEN`
- Secrets `TEST_USER_1_PASSWORD` and `TEST_USER_2_PASSWORD`, for the payment test
- Variable `PROD_ENABLED`, set to `true` once prod's own Supabase project is ready
- Variable `PROD_URL`, the address of the prod site. This starts the hourly test.

Environment `prod`, under Settings > Environments, with its own variables:

- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID`
- Secret `SUPABASE_PROD_ACCESS_TOKEN`, see "Prod backend"

The three variables are public values. Never store a Supabase service-role key here. A
prod deployment stops if one is missing, so prod can't use dev's data. The `dev`
environment uses the project in `.env` unless it has the same variables.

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

## Prod backend

`.github/workflows/prod-backend.yml` builds prod's own Supabase project and keeps
it up to date. It runs before each prod site deployment, or by hand from `main`.
It refuses to run on the dev project.

1. **Database**, in one transaction, so a failure changes nothing:
   `supabase/fresh-project/baseline.sql` (the tables from before 24 December 2026,
   which the older migrations can't build), then every migration from
   `20261224210000` on that prod doesn't have yet, then the sign-in code rule for
   every table and the checks in `check.sql`.
2. **Sign-in settings** from `supabase/fresh-project/config.toml`. Sign-ups are closed.
3. **Functions**: the person search and the wallet key. Card payments, test
   payments and the ID check are not on prod.

`npm run test:fresh-project` builds the same database in a throwaway container
and checks who can read and write what. It needs Docker and runs in every check.

To set prod up, once:

1. Create a Supabase project in `eu-central-1` (Frankfurt), like dev. Leave
   "Automatically expose new tables" off.
2. Create a Supabase access token limited to that project, with read and write on
   Database, Auth, Edge Functions, Edge function secrets and project settings.
3. In the GitHub environment `prod`, save the three variables and the secret
   above. Limit the environment to the branch `main`.
4. Make a long random `WALLET_MASTER_KEY`, keep a copy in a password manager, and
   save it in Supabase under Edge Functions > Secrets. Use a different one from
   dev. If it is lost or changed, no saved wallet can be opened again.
5. Set `PROD_ENABLED` to `true`, then merge `develop` into `main`.
6. Once the site is up, set `PROD_URL` to start the hourly test.

Before the first tester: an email service (Supabase's own only writes to the
project's team) and daily backups, which the free plan doesn't have.

### New migrations

- Name them `<14-digit time>_<name>.sql`, later than the newest one. Never edit one
  that prod already has.
- A new Supabase project grants nothing by itself. For a table in `public`, turn on
  row level security and grant each role what it needs, also `service_role`.
- Revoke new functions in `public` from `PUBLIC, anon` unless signed-out visitors need them.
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

Checks tagged `@hosted` need the real backend and run only against a deployed site.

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
