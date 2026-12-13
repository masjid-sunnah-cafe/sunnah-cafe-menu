/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_ADMIN_EMAIL?: string
  readonly VITE_ADMIN_PASSWORD?: string
  /** "true" sends every online payment through SumUp Hosted Checkout instead of the payment link. */
  readonly VITE_SUMUP_HOSTED_CHECKOUT?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
