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

These three are public values. Never store a Supabase service-role key here. A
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
