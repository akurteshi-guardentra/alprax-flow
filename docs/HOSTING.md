# Hosting

| Branch | Site | Supabase project | What runs |
| --- | --- | --- | --- |
| pull request | preview `pr-<number>` of `alprax-dev` | dev | checks, preview, smoke test |
| `develop` | `alprax-dev` | dev | checks, deploy, smoke test |
| `main` | `alprax-prod` | prod | checks, deploy, smoke test, then a smoke test every hour |

The app is a static site on Cloudflare Workers (`wrangler.jsonc`). Cloudflare
recommends this over Pages for new sites. `.github/workflows/hosting.yml` does
the deployment. Until `CLOUDFLARE_ACCOUNT_ID` exists, only the checks run.

## Settings in GitHub

Repository, under Settings > Secrets and variables > Actions:

- Secret `CLOUDFLARE_API_TOKEN`
- Variable `CLOUDFLARE_ACCOUNT_ID`
- Variable `PROD_URL`, the address of the prod site. This starts the hourly test.

Environments `dev` and `prod`, under Settings > Environments, each with its own variables:

- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID`

These three are public values. Never store a Supabase service-role key here. A
deployment stops if they are missing, so it can't use another environment's data.

Push `develop` first: previews need the `alprax-dev` site to exist.

In each Supabase project, set Authentication > URL Configuration to that site's
address, or email links and password resets will point to the wrong place.

## Smoke test

`e2e/smoke.spec.ts` only reads, so it is safe on prod.

- Local build: `npm run build && npm run test:e2e`
- A deployed site: `SMOKE_URL=https://... npm run test:e2e`

Checks tagged `@hosted` need the real backend and run only against a deployed site.
