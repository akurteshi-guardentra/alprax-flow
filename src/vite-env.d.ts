
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_ANON_KEY: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string
  readonly VITE_SUPABASE_PROJECT_ID: string
  /** The website's address, for links that the phone apps give to others. */
  readonly VITE_SITE_URL?: string
  readonly VITE_SUPPORT_EMAIL?: string
  /** Turns on the real-money test: see docs/REAL-MONEY-TEST.md. */
  readonly VITE_REAL_MONEY_TEST_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
