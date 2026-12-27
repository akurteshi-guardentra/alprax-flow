-- The tables Alprax had before the migrations of 24 December 2026.
--
-- For a new, empty Supabase project only, through build.mjs. The first tables
-- were made by hand, so the older migrations can't build a project. build.mjs
-- runs this file, then every migration from 20261224210000 on.
--
-- Access starts out closed:
-- - Signed-out visitors (anon) can use no table.
-- - Signed-in users can do only what a policy here allows. Tables that a later
--   migration makes read-only are read-only from the start.
-- It holds no rows and no scheduled jobs.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Nothing in public is reachable just because it exists.
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

CREATE TYPE public.app_role AS ENUM ('admin', 'moderator', 'user');
CREATE TYPE public.auth_factor_status AS ENUM ('pending', 'verified', 'disabled');
CREATE TYPE public.auth_method AS ENUM ('password', 'fingerprint', 'number');
CREATE TYPE public.batch_status AS ENUM ('pending', 'processing', 'completed', 'failed');
CREATE TYPE public.kyc_status AS ENUM ('basic', 'pending', 'verified');

CREATE TABLE public.batch_transfer_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  batch_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  amount numeric NOT NULL,
  status public.batch_status DEFAULT 'pending'::public.batch_status,
  stellar_transaction_id uuid,
  error_message text,
  CONSTRAINT positive_amount CHECK ((amount > (0)::numeric)),
  CONSTRAINT batch_transfer_items_pkey PRIMARY KEY (id)
);
CREATE TABLE public.batch_transfers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  status public.batch_status DEFAULT 'pending'::public.batch_status,
  total_amount numeric NOT NULL,
  recipient_count integer NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  processed_at timestamp with time zone,
  error_message text,
  CONSTRAINT positive_amount CHECK ((total_amount > (0)::numeric)),
  CONSTRAINT positive_recipient_count CHECK ((recipient_count > 0)),
  CONSTRAINT batch_transfers_pkey PRIMARY KEY (id)
);
CREATE TABLE public.business_profiles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  business_name text NOT NULL,
  registration_number text,
  business_type text NOT NULL,
  industry text,
  verified boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT business_profiles_pkey PRIMARY KEY (id)
);
CREATE TABLE public.chat_messages (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  conversation_id uuid DEFAULT gen_random_uuid() NOT NULL,
  role text NOT NULL,
  content text NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT chat_messages_role_check CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text, 'system'::text]))),
  CONSTRAINT chat_messages_pkey PRIMARY KEY (id)
);
CREATE TABLE public.contacts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  contact_type text NOT NULL,
  identifier text NOT NULL,
  label text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT contacts_contact_type_check CHECK ((contact_type = ANY (ARRAY['phone'::text, 'email'::text, 'alprax_id'::text]))),
  CONSTRAINT contacts_pkey PRIMARY KEY (id),
  CONSTRAINT contacts_user_id_contact_type_identifier_key UNIQUE (user_id, contact_type, identifier)
);
CREATE TABLE public.currency_alerts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  from_currency text NOT NULL,
  to_currency text NOT NULL,
  target_rate numeric NOT NULL,
  current_rate numeric,
  alert_type text DEFAULT 'above'::text,
  is_active boolean DEFAULT true,
  triggered_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT currency_alerts_pkey PRIMARY KEY (id)
);
CREATE TABLE public.early_access_features (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  feature_name text NOT NULL,
  description text,
  status text DEFAULT 'active'::text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT early_access_features_status_check CHECK ((status = ANY (ARRAY['active'::text, 'beta'::text, 'deprecated'::text]))),
  CONSTRAINT early_access_features_pkey PRIMARY KEY (id)
);
CREATE TABLE public.exchange_rates (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  from_currency text NOT NULL,
  to_currency text NOT NULL,
  rate numeric NOT NULL,
  last_updated timestamp with time zone DEFAULT now(),
  CONSTRAINT exchange_rates_pkey PRIMARY KEY (id),
  CONSTRAINT exchange_rates_from_currency_to_currency_key UNIQUE (from_currency, to_currency)
);
CREATE TABLE public.exchanges (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  from_currency character varying(5) NOT NULL,
  to_currency character varying(5) NOT NULL,
  amount numeric(15,4) NOT NULL,
  rate numeric(15,4),
  status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  completed_at timestamp with time zone,
  CONSTRAINT exchanges_amount_check CHECK ((amount > (0)::numeric)),
  CONSTRAINT exchanges_status_check CHECK (((status)::text = ANY (ARRAY[('completed'::character varying)::text, ('pending'::character varying)::text, ('failed'::character varying)::text]))),
  CONSTRAINT exchanges_pkey PRIMARY KEY (id)
);
CREATE TABLE public.family_groups (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  creator_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  group_code text NOT NULL,
  total_savings numeric DEFAULT 0,
  monthly_goal numeric DEFAULT 0,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT family_groups_pkey PRIMARY KEY (id),
  CONSTRAINT family_groups_group_code_key UNIQUE (group_code)
);
CREATE TABLE public.family_members (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  family_group_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text DEFAULT 'member'::text,
  contribution_amount numeric DEFAULT 0,
  joined_at timestamp with time zone DEFAULT now(),
  CONSTRAINT family_members_pkey PRIMARY KEY (id),
  CONSTRAINT family_members_family_group_id_user_id_key UNIQUE (family_group_id, user_id)
);
CREATE TABLE public.favorite_recipients (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  recipient_name text NOT NULL,
  stellar_address text NOT NULL,
  country text NOT NULL,
  currency text NOT NULL,
  relationship text,
  last_sent_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now(),
  recipient_email text,
  recipient_phone text,
  recipient_identifier_type text,
  CONSTRAINT favorite_recipients_recipient_identifier_type_check CHECK ((recipient_identifier_type = ANY (ARRAY['email'::text, 'phone'::text]))),
  CONSTRAINT favorite_recipients_pkey PRIMARY KEY (id),
  CONSTRAINT favorite_recipients_user_id_stellar_address_key UNIQUE (user_id, stellar_address)
);
CREATE TABLE public.feature_access (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  feature_name text NOT NULL,
  access_type text DEFAULT 'standard'::text NOT NULL,
  granted_at timestamp with time zone DEFAULT now(),
  expires_at timestamp with time zone,
  CONSTRAINT feature_access_pkey PRIMARY KEY (id)
);
CREATE TABLE public.feature_tiers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tier_name text NOT NULL,
  monthly_price numeric NOT NULL,
  features jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT feature_tiers_pkey PRIMARY KEY (id)
);
CREATE TABLE public.fee_structure (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tier_level text NOT NULL,
  base_fee_percentage numeric NOT NULL,
  min_fee numeric NOT NULL,
  max_fee numeric NOT NULL,
  exchange_rate_margin numeric NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT fee_structure_pkey PRIMARY KEY (id)
);
CREATE TABLE public.funding_transactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  payment_intent_id uuid,
  amount_usd numeric NOT NULL,
  amount_xlm numeric,
  exchange_rate numeric,
  status text DEFAULT 'pending'::text NOT NULL,
  stellar_tx_hash text,
  error_message text,
  completed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT funding_transactions_pkey PRIMARY KEY (id)
);
CREATE TABLE public.kyc_verifications (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  status public.kyc_status DEFAULT 'pending'::public.kyc_status,
  submitted_at timestamp with time zone DEFAULT now(),
  verified_at timestamp with time zone,
  document_type text NOT NULL,
  document_url text NOT NULL,
  notes text,
  verification_type text,
  rejection_reason text,
  additional_documents jsonb,
  CONSTRAINT kyc_verifications_verification_type_check CHECK ((verification_type = ANY (ARRAY['basic'::text, 'advanced'::text, 'business'::text]))),
  CONSTRAINT kyc_verifications_pkey PRIMARY KEY (id)
);
CREATE TABLE public.orders (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid,
  stripe_session_id text,
  amount integer NOT NULL,
  currency text DEFAULT 'usd'::text,
  status text DEFAULT 'pending'::text,
  payment_method text,
  description text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT orders_pkey PRIMARY KEY (id),
  CONSTRAINT orders_stripe_session_id_key UNIQUE (stripe_session_id)
);
CREATE TABLE public.payment_errors (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  transaction_id uuid,
  error_type text NOT NULL,
  error_message text NOT NULL,
  error_details jsonb DEFAULT '{}'::jsonb,
  stellar_tx_hash text,
  retry_count integer DEFAULT 0,
  created_at timestamp with time zone DEFAULT now(),
  resolved_at timestamp with time zone,
  CONSTRAINT payment_errors_pkey PRIMARY KEY (id)
);
CREATE TABLE public.payment_intents (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  stripe_payment_intent_id text NOT NULL,
  amount integer NOT NULL,
  currency text DEFAULT 'usd'::text NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  client_secret text,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT payment_intents_pkey PRIMARY KEY (id),
  CONSTRAINT payment_intents_stripe_payment_intent_id_key UNIQUE (stripe_payment_intent_id)
);
CREATE TABLE public.payment_method_credentials (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  payment_method_id uuid NOT NULL,
  encrypted_data text NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT payment_method_credentials_pkey PRIMARY KEY (id)
);
CREATE TABLE public.payment_methods (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  type character varying NOT NULL,
  provider character varying NOT NULL,
  details jsonb NOT NULL,
  is_default boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  last_used_at timestamp with time zone,
  status character varying DEFAULT 'active'::character varying,
  CONSTRAINT payment_methods_type_check CHECK (((type)::text = ANY (ARRAY[('credit_card'::character varying)::text, ('bank_account'::character varying)::text, ('crypto_wallet'::character varying)::text]))),
  CONSTRAINT payment_methods_pkey PRIMARY KEY (id)
);
CREATE TABLE public.payment_rules (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  rule_name text NOT NULL,
  rule_type text NOT NULL,
  trigger_config jsonb DEFAULT '{}'::jsonb NOT NULL,
  action_config jsonb DEFAULT '{}'::jsonb NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  last_triggered_at timestamp with time zone,
  next_trigger_at timestamp with time zone,
  execution_count integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT payment_rules_rule_type_check CHECK ((rule_type = ANY (ARRAY['scheduled'::text, 'conditional'::text, 'split'::text]))),
  CONSTRAINT payment_rules_pkey PRIMARY KEY (id)
);
CREATE TABLE public.payment_transactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  amount numeric NOT NULL,
  from_currency text NOT NULL,
  to_currency text NOT NULL,
  exchange_rate numeric NOT NULL,
  converted_amount numeric NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  payment_method text,
  payment_provider text,
  provider_transaction_id text,
  created_at timestamp with time zone DEFAULT now(),
  completed_at timestamp with time zone,
  error_message text,
  metadata jsonb,
  CONSTRAINT payment_transactions_pkey PRIMARY KEY (id)
);
CREATE TABLE public.profiles (
  id uuid NOT NULL,
  username text,
  full_name text,
  avatar_url text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  onboarding_completed boolean DEFAULT false,
  onboarding_step text DEFAULT 'profile'::text,
  phone_number text,
  country text,
  preferred_language text,
  notification_preferences jsonb DEFAULT '{"rate_alerts": true, "transfer_updates": true}'::jsonb,
  kyc_level text DEFAULT 'basic'::text,
  kyc_verified_at timestamp with time zone,
  reward_tier_id integer,
  preferred_currency text DEFAULT 'USD'::text,
  show_crypto_details boolean DEFAULT false,
  user_account_id text,
  CONSTRAINT profiles_preferred_currency_check CHECK ((preferred_currency = ANY (ARRAY['USD'::text, 'EUR'::text, 'GBP'::text]))),
  CONSTRAINT profiles_pkey PRIMARY KEY (id),
  CONSTRAINT profiles_user_account_id_key UNIQUE (user_account_id)
);
CREATE TABLE public.rate_alerts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  from_currency text NOT NULL,
  to_currency text NOT NULL,
  target_rate numeric NOT NULL,
  is_active boolean DEFAULT true,
  created_at timestamp with time zone DEFAULT now(),
  triggered_at timestamp with time zone,
  CONSTRAINT rate_alerts_pkey PRIMARY KEY (id)
);
CREATE TABLE public.referral_clicks (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  referral_code_id uuid NOT NULL,
  clicked_at timestamp with time zone DEFAULT now(),
  ip_address inet,
  user_agent text,
  country text,
  converted boolean DEFAULT false,
  converted_at timestamp with time zone,
  conversion_value numeric DEFAULT 0,
  CONSTRAINT referral_clicks_pkey PRIMARY KEY (id)
);
CREATE TABLE public.referral_codes (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  code text NOT NULL,
  rewards_earned numeric DEFAULT 0,
  created_at timestamp with time zone DEFAULT now(),
  referral_link text,
  qr_code_url text,
  total_clicks integer DEFAULT 0,
  successful_conversions integer DEFAULT 0,
  family_bonus_multiplier numeric DEFAULT 1.0,
  tier_level text DEFAULT 'bronze'::text,
  monthly_referrals integer DEFAULT 0,
  last_reset_date timestamp with time zone DEFAULT now(),
  CONSTRAINT referral_codes_pkey PRIMARY KEY (id),
  CONSTRAINT referral_codes_code_key UNIQUE (code)
);
CREATE TABLE public.referrals (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  referrer_id uuid NOT NULL,
  referred_id uuid NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  reward_amount numeric DEFAULT 0,
  created_at timestamp with time zone DEFAULT now(),
  completed_at timestamp with time zone,
  CONSTRAINT referrals_pkey PRIMARY KEY (id)
);
CREATE TABLE public.remittance_rates (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  from_country text NOT NULL,
  to_country text NOT NULL,
  provider text NOT NULL,
  fee_percentage numeric NOT NULL,
  fixed_fee numeric NOT NULL,
  processing_time text NOT NULL,
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT remittance_rates_pkey PRIMARY KEY (id)
);
CREATE TABLE public.reward_tiers (
  id serial,
  name character varying(255) NOT NULL,
  monthly_transfer_limit numeric(15,2),
  cashback_percentage numeric(5,2) NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT reward_tiers_pkey PRIMARY KEY (id)
);
CREATE TABLE public.reward_transactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid,
  points numeric NOT NULL,
  transaction_type text,
  description text,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT reward_transactions_transaction_type_check CHECK ((transaction_type = ANY (ARRAY['earn'::text, 'redeem'::text]))),
  CONSTRAINT reward_transactions_pkey PRIMARY KEY (id)
);
CREATE TABLE public.stellar_accounts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  public_key text NOT NULL,
  encrypted_secret text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  last_sync_at timestamp with time zone DEFAULT now(),
  account_name text,
  is_primary boolean DEFAULT true,
  CONSTRAINT stellar_accounts_pkey PRIMARY KEY (id),
  CONSTRAINT stellar_accounts_user_id_public_key_key UNIQUE (user_id, public_key)
);
CREATE TABLE public.stellar_transactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  stellar_tx_hash text NOT NULL,
  transaction_type text NOT NULL,
  from_asset text NOT NULL,
  to_asset text NOT NULL,
  amount numeric NOT NULL,
  fee numeric NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  memo text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  completed_at timestamp with time zone,
  error_message text,
  transfer_purpose text,
  recipient_name text,
  recipient_country text,
  fees_saved numeric,
  transfer_category text,
  fiat_amount numeric,
  fiat_currency text DEFAULT 'USD'::text,
  exchange_rate_at_time numeric,
  confirmation_id text,
  CONSTRAINT stellar_transactions_fiat_currency_check CHECK ((fiat_currency = ANY (ARRAY['USD'::text, 'EUR'::text, 'GBP'::text]))),
  CONSTRAINT stellar_transactions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text, 'failed'::text]))),
  CONSTRAINT stellar_transactions_transaction_type_check CHECK ((transaction_type = ANY (ARRAY['payment'::text, 'conversion'::text, 'anchor_deposit'::text, 'anchor_withdrawal'::text]))),
  CONSTRAINT stellar_transactions_pkey PRIMARY KEY (id),
  CONSTRAINT stellar_transactions_confirmation_id_key UNIQUE (confirmation_id),
  CONSTRAINT stellar_transactions_stellar_tx_hash_key UNIQUE (stellar_tx_hash)
);
CREATE TABLE public.stored_payment_methods (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  stripe_payment_method_id text NOT NULL,
  type text NOT NULL,
  card_last4 text,
  card_brand text,
  card_exp_month integer,
  card_exp_year integer,
  is_default boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT stored_payment_methods_pkey PRIMARY KEY (id)
);
CREATE TABLE public.transaction_fees (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  transaction_id uuid,
  fee_amount numeric NOT NULL,
  fee_type text NOT NULL,
  calculated_at timestamp with time zone DEFAULT now(),
  user_id uuid,
  CONSTRAINT transaction_fees_pkey PRIMARY KEY (id)
);
CREATE TABLE public.transaction_queue (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  recipient_address text NOT NULL,
  amount numeric NOT NULL,
  memo text,
  metadata jsonb DEFAULT '{}'::jsonb,
  status text DEFAULT 'pending'::text NOT NULL,
  priority integer DEFAULT 0,
  attempts integer DEFAULT 0,
  max_attempts integer DEFAULT 3,
  created_at timestamp with time zone DEFAULT now(),
  started_at timestamp with time zone,
  completed_at timestamp with time zone,
  error_message text,
  stellar_tx_hash text,
  CONSTRAINT transaction_queue_pkey PRIMARY KEY (id)
);
CREATE TABLE public.transactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  type character varying(10) NOT NULL,
  amount numeric(15,2) NOT NULL,
  currency character varying(5) NOT NULL,
  category character varying(50) NOT NULL,
  description text,
  "date" timestamp with time zone DEFAULT now() NOT NULL,
  status character varying(10) DEFAULT 'completed'::character varying NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT transactions_amount_check CHECK ((amount > (0)::numeric)),
  CONSTRAINT transactions_status_check CHECK (((status)::text = ANY (ARRAY[('completed'::character varying)::text, ('pending'::character varying)::text, ('failed'::character varying)::text]))),
  CONSTRAINT transactions_type_check CHECK (((type)::text = ANY (ARRAY[('income'::character varying)::text, ('expense'::character varying)::text, ('transfer'::character varying)::text]))),
  CONSTRAINT transactions_pkey PRIMARY KEY (id)
);
CREATE TABLE public.transfer_impact_metrics (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  transaction_id uuid NOT NULL,
  traditional_fee_estimate numeric NOT NULL,
  actual_fee numeric NOT NULL,
  fees_saved numeric NOT NULL,
  carbon_footprint_saved numeric DEFAULT 0,
  processing_time_saved integer,
  created_at timestamp with time zone DEFAULT now(),
  reward_tier_id integer,
  cashback_earned numeric(15,2) DEFAULT 0.00,
  CONSTRAINT transfer_impact_metrics_pkey PRIMARY KEY (id),
  CONSTRAINT transfer_impact_metrics_transaction_id_key UNIQUE (transaction_id)
);
CREATE TABLE public.transfer_recipients (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  recipient_name text NOT NULL,
  stellar_address text NOT NULL,
  local_bank_account text,
  mobile_wallet text,
  country text NOT NULL,
  city text,
  relationship text,
  preferred_amount numeric,
  transfer_frequency text,
  next_scheduled_date timestamp with time zone,
  is_family_member boolean DEFAULT false,
  family_group_id uuid,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT transfer_recipients_pkey PRIMARY KEY (id)
);
CREATE TABLE public.transfer_templates (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  name text NOT NULL,
  recipient_id uuid NOT NULL,
  amount numeric NOT NULL,
  currency text NOT NULL,
  frequency text,
  scheduled_day integer,
  next_transfer_date timestamp with time zone,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT valid_scheduled_day CHECK (((scheduled_day >= 1) AND (scheduled_day <= 31))),
  CONSTRAINT transfer_templates_pkey PRIMARY KEY (id)
);
CREATE TABLE public.two_factor_auth (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  type text NOT NULL,
  status public.auth_factor_status DEFAULT 'pending'::public.auth_factor_status,
  secret text NOT NULL,
  backup_codes jsonb,
  created_at timestamp with time zone DEFAULT now(),
  verified_at timestamp with time zone,
  CONSTRAINT two_factor_auth_type_check CHECK ((type = ANY (ARRAY['app'::text, 'sms'::text]))),
  CONSTRAINT two_factor_auth_pkey PRIMARY KEY (id),
  CONSTRAINT two_factor_auth_user_id_type_key UNIQUE (user_id, type)
);
CREATE TABLE public.user_auth_methods (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  auth_method public.auth_method NOT NULL,
  enabled boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  auth_number character varying(255),
  fingerprint_hash character varying(255),
  CONSTRAINT user_auth_methods_pkey PRIMARY KEY (id),
  CONSTRAINT user_auth_methods_user_id_auth_method_key UNIQUE (user_id, auth_method)
);
CREATE TABLE public.user_feature_access (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid,
  feature_id uuid,
  access_granted_at timestamp with time zone DEFAULT now(),
  access_expires_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT user_feature_access_pkey PRIMARY KEY (id),
  CONSTRAINT user_feature_access_user_id_feature_id_key UNIQUE (user_id, feature_id)
);
CREATE TABLE public.user_rewards (
  id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
  user_id uuid NOT NULL,
  transaction_id uuid,
  reward_amount numeric(15,2) NOT NULL,
  cashback_percentage numeric(5,2) NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT user_rewards_pkey PRIMARY KEY (id)
);
CREATE TABLE public.user_roles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  role public.app_role NOT NULL,
  CONSTRAINT user_roles_pkey PRIMARY KEY (id),
  CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role)
);
CREATE TABLE public.user_wallets (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid,
  currency text NOT NULL,
  balance numeric DEFAULT 0,
  is_primary boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT user_wallets_pkey PRIMARY KEY (id),
  CONSTRAINT user_wallets_user_id_currency_key UNIQUE (user_id, currency)
);
CREATE TABLE public.verification_attempts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  front_document_url text,
  back_document_url text,
  selfie_url text,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  document_type text,
  scan_reference text,
  rejection_reason text,
  attempts integer DEFAULT 0,
  is_blur boolean DEFAULT false,
  CONSTRAINT verification_attempts_pkey PRIMARY KEY (id)
);
CREATE TABLE public.verification_results (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  attempt_id uuid NOT NULL,
  verification_type text NOT NULL,
  result jsonb,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  CONSTRAINT verification_results_pkey PRIMARY KEY (id)
);
CREATE TABLE public.wallet_balances (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  currency character varying(5) NOT NULL,
  amount numeric(15,4) DEFAULT 0 NOT NULL,
  change numeric(5,2),
  last_updated timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT wallet_balances_pkey PRIMARY KEY (id),
  CONSTRAINT wallet_balances_user_id_currency_key UNIQUE (user_id, currency)
);

-- References
ALTER TABLE public.batch_transfer_items ADD CONSTRAINT batch_transfer_items_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.batch_transfers(id);
ALTER TABLE public.batch_transfer_items ADD CONSTRAINT batch_transfer_items_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.favorite_recipients(id);
ALTER TABLE public.batch_transfer_items ADD CONSTRAINT batch_transfer_items_stellar_transaction_id_fkey FOREIGN KEY (stellar_transaction_id) REFERENCES public.stellar_transactions(id);
ALTER TABLE public.batch_transfers ADD CONSTRAINT batch_transfers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.business_profiles ADD CONSTRAINT business_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.business_profiles ADD CONSTRAINT fk_business_user FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.currency_alerts ADD CONSTRAINT currency_alerts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.exchanges ADD CONSTRAINT fk_user_exchange FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.family_groups ADD CONSTRAINT family_groups_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.family_members ADD CONSTRAINT family_members_family_group_id_fkey FOREIGN KEY (family_group_id) REFERENCES public.family_groups(id) ON DELETE CASCADE;
ALTER TABLE public.family_members ADD CONSTRAINT family_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.favorite_recipients ADD CONSTRAINT favorite_recipients_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.feature_access ADD CONSTRAINT feature_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.feature_access ADD CONSTRAINT fk_feature_user FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.funding_transactions ADD CONSTRAINT funding_transactions_payment_intent_id_fkey FOREIGN KEY (payment_intent_id) REFERENCES public.payment_intents(id);
ALTER TABLE public.funding_transactions ADD CONSTRAINT funding_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.kyc_verifications ADD CONSTRAINT fk_profile FOREIGN KEY (user_id) REFERENCES public.profiles(id);
ALTER TABLE public.kyc_verifications ADD CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.kyc_verifications ADD CONSTRAINT kyc_verifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.orders ADD CONSTRAINT orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.payment_intents ADD CONSTRAINT payment_intents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.payment_method_credentials ADD CONSTRAINT payment_method_credentials_payment_method_id_fkey FOREIGN KEY (payment_method_id) REFERENCES public.payment_methods(id) ON DELETE CASCADE;
ALTER TABLE public.payment_methods ADD CONSTRAINT payment_methods_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.payment_rules ADD CONSTRAINT payment_rules_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.payment_transactions ADD CONSTRAINT payment_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_reward_tier_id_fkey FOREIGN KEY (reward_tier_id) REFERENCES public.reward_tiers(id);
ALTER TABLE public.rate_alerts ADD CONSTRAINT rate_alerts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.referral_clicks ADD CONSTRAINT referral_clicks_referral_code_id_fkey FOREIGN KEY (referral_code_id) REFERENCES public.referral_codes(id) ON DELETE CASCADE;
ALTER TABLE public.referral_codes ADD CONSTRAINT fk_referral_user FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.referral_codes ADD CONSTRAINT referral_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.referrals ADD CONSTRAINT fk_referred FOREIGN KEY (referred_id) REFERENCES auth.users(id);
ALTER TABLE public.referrals ADD CONSTRAINT fk_referrer FOREIGN KEY (referrer_id) REFERENCES auth.users(id);
ALTER TABLE public.referrals ADD CONSTRAINT referrals_referred_id_fkey FOREIGN KEY (referred_id) REFERENCES auth.users(id);
ALTER TABLE public.referrals ADD CONSTRAINT referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES auth.users(id);
ALTER TABLE public.reward_transactions ADD CONSTRAINT reward_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.stellar_accounts ADD CONSTRAINT stellar_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.stellar_transactions ADD CONSTRAINT stellar_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.stored_payment_methods ADD CONSTRAINT stored_payment_methods_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.transaction_fees ADD CONSTRAINT transaction_fees_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.stellar_transactions(id);
ALTER TABLE public.transaction_fees ADD CONSTRAINT transaction_fees_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.transactions ADD CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.transfer_impact_metrics ADD CONSTRAINT transfer_impact_metrics_reward_tier_id_fkey FOREIGN KEY (reward_tier_id) REFERENCES public.reward_tiers(id);
ALTER TABLE public.transfer_impact_metrics ADD CONSTRAINT transfer_impact_metrics_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.stellar_transactions(id);
ALTER TABLE public.transfer_impact_metrics ADD CONSTRAINT transfer_impact_metrics_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.transfer_recipients ADD CONSTRAINT transfer_recipients_family_group_id_fkey FOREIGN KEY (family_group_id) REFERENCES public.family_groups(id);
ALTER TABLE public.transfer_recipients ADD CONSTRAINT transfer_recipients_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.transfer_templates ADD CONSTRAINT transfer_templates_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.favorite_recipients(id);
ALTER TABLE public.transfer_templates ADD CONSTRAINT transfer_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.user_auth_methods ADD CONSTRAINT user_auth_methods_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.user_feature_access ADD CONSTRAINT user_feature_access_feature_id_fkey FOREIGN KEY (feature_id) REFERENCES public.early_access_features(id) ON DELETE CASCADE;
ALTER TABLE public.user_feature_access ADD CONSTRAINT user_feature_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.user_rewards ADD CONSTRAINT user_rewards_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id);
ALTER TABLE public.user_rewards ADD CONSTRAINT user_rewards_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.user_wallets ADD CONSTRAINT user_wallets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.verification_attempts ADD CONSTRAINT verification_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.verification_results ADD CONSTRAINT verification_results_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES public.verification_attempts(id) ON DELETE CASCADE;
ALTER TABLE public.wallet_balances ADD CONSTRAINT fk_user_wallet FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- Indexes
CREATE INDEX idx_chat_messages_created ON public.chat_messages USING btree (created_at);
CREATE INDEX idx_chat_messages_user_conv ON public.chat_messages USING btree (user_id, conversation_id);
CREATE INDEX idx_exchanges_user_date ON public.exchanges USING btree (user_id, created_at);
CREATE INDEX idx_favorite_recipients_email ON public.favorite_recipients USING btree (recipient_email);
CREATE INDEX idx_favorite_recipients_phone ON public.favorite_recipients USING btree (recipient_phone);
CREATE INDEX idx_funding_transactions_payment_intent ON public.funding_transactions USING btree (payment_intent_id);
CREATE INDEX idx_funding_transactions_user_id ON public.funding_transactions USING btree (user_id);
CREATE INDEX idx_funding_transactions_user_id_status ON public.funding_transactions USING btree (user_id, status);
CREATE INDEX idx_orders_created_at ON public.orders USING btree (created_at DESC);
CREATE INDEX idx_orders_pending_payments ON public.orders USING btree (created_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text]));
CREATE INDEX idx_orders_status ON public.orders USING btree (status);
CREATE INDEX idx_orders_stripe_session_id ON public.orders USING btree (stripe_session_id);
CREATE INDEX idx_orders_user_id ON public.orders USING btree (user_id);
CREATE INDEX idx_orders_user_id_status ON public.orders USING btree (user_id, status);
CREATE INDEX idx_payment_errors_user_created ON public.payment_errors USING btree (user_id, created_at DESC);
CREATE INDEX idx_payment_intents_stripe_id ON public.payment_intents USING btree (stripe_payment_intent_id);
CREATE INDEX idx_payment_intents_user_id ON public.payment_intents USING btree (user_id);
CREATE INDEX idx_payment_intents_user_id_status ON public.payment_intents USING btree (user_id, status);
CREATE UNIQUE INDEX unique_default_per_user ON public.payment_methods USING btree (user_id, type) WHERE (is_default = true);
CREATE INDEX idx_payment_rules_active_next ON public.payment_rules USING btree (is_active, next_trigger_at) WHERE (is_active = true);
CREATE INDEX idx_payment_rules_user_id ON public.payment_rules USING btree (user_id);
CREATE INDEX idx_profiles_onboarding ON public.profiles USING btree (onboarding_completed);
CREATE INDEX idx_profiles_user_account_id ON public.profiles USING btree (user_account_id);
CREATE INDEX idx_remittance_rates_countries ON public.remittance_rates USING btree (from_country, to_country);
CREATE INDEX idx_stellar_accounts_primary ON public.stellar_accounts USING btree (user_id, is_primary);
CREATE UNIQUE INDEX idx_stellar_accounts_user_primary ON public.stellar_accounts USING btree (user_id) WHERE (is_primary = true);
CREATE INDEX idx_stellar_transactions_confirmation_id ON public.stellar_transactions USING btree (confirmation_id);
CREATE INDEX idx_stellar_transactions_user_id_status ON public.stellar_transactions USING btree (user_id, status);
CREATE INDEX idx_stellar_transactions_user_status ON public.stellar_transactions USING btree (user_id, status, created_at DESC);
CREATE INDEX idx_stored_payment_methods_user_id ON public.stored_payment_methods USING btree (user_id);
CREATE INDEX idx_transaction_queue_processing ON public.transaction_queue USING btree (status, priority DESC, created_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text]));
CREATE INDEX idx_transaction_queue_status ON public.transaction_queue USING btree (status, created_at);
CREATE INDEX idx_transactions_user_date ON public.transactions USING btree (user_id, date);
CREATE INDEX idx_wallet_balances_user ON public.wallet_balances USING btree (user_id);

-- Functions
CREATE OR REPLACE FUNCTION public.generate_confirmation_id()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.confirmation_id IS NULL AND NEW.stellar_tx_hash IS NOT NULL THEN
    NEW.confirmation_id := 'CNF-' || UPPER(SUBSTRING(NEW.stellar_tx_hash FROM 1 FOR 10));
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.generate_confirmation_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_confirmation_id() TO service_role;

CREATE OR REPLACE FUNCTION public.generate_user_account_id()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.user_account_id IS NULL THEN
    NEW.user_account_id := 'ALF-' || UPPER(SUBSTRING(MD5(RANDOM()::TEXT || NEW.id::TEXT) FROM 1 FOR 8));
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.generate_user_account_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_user_account_id() TO service_role;

CREATE OR REPLACE FUNCTION public.get_user_primary_stellar_account(user_uuid uuid)
 RETURNS TABLE(id uuid, public_key text, encrypted_secret text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() != user_uuid THEN
    RAISE EXCEPTION 'Access denied';
  END IF;
  RETURN QUERY
    SELECT sa.id, sa.public_key, sa.encrypted_secret, sa.created_at
    FROM public.stellar_accounts sa
    WHERE sa.user_id = user_uuid
    ORDER BY sa.is_primary DESC NULLS LAST, sa.created_at DESC
    LIMIT 1;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_user_primary_stellar_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_primary_stellar_account(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  );
$function$;
REVOKE ALL ON FUNCTION public.has_role(uuid,public.app_role) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(uuid,public.app_role) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_updated_at_column() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_updated_at_column() TO service_role;

-- Triggers
CREATE TRIGGER update_orders_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_family_groups_updated_at BEFORE UPDATE ON public.family_groups FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_transfer_recipients_updated_at BEFORE UPDATE ON public.transfer_recipients FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER set_user_account_id BEFORE INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.generate_user_account_id();
CREATE TRIGGER set_confirmation_id BEFORE INSERT OR UPDATE ON public.stellar_transactions FOR EACH ROW EXECUTE FUNCTION public.generate_confirmation_id();
CREATE TRIGGER update_payment_rules_updated_at BEFORE UPDATE ON public.payment_rules FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Access. Row rules are on for every table; without a policy nothing is visible.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END;
$$;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

GRANT SELECT ON public.batch_transfer_items TO authenticated;
GRANT SELECT ON public.batch_transfers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_profiles TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.chat_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.contacts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.currency_alerts TO authenticated;
GRANT SELECT ON public.early_access_features TO authenticated;
GRANT SELECT ON public.exchange_rates TO authenticated;
GRANT SELECT ON public.exchanges TO authenticated;
GRANT SELECT ON public.family_groups TO authenticated;
GRANT SELECT ON public.family_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.favorite_recipients TO authenticated;
GRANT SELECT ON public.feature_access TO authenticated;
GRANT SELECT ON public.feature_tiers TO authenticated;
GRANT SELECT ON public.fee_structure TO authenticated;
GRANT SELECT ON public.funding_transactions TO authenticated;
GRANT SELECT ON public.kyc_verifications TO authenticated;
GRANT SELECT ON public.orders TO authenticated;
GRANT SELECT ON public.payment_errors TO authenticated;
GRANT SELECT ON public.payment_intents TO authenticated;
GRANT SELECT ON public.payment_methods TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_rules TO authenticated;
GRANT SELECT ON public.payment_transactions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_alerts TO authenticated;
GRANT SELECT ON public.referral_clicks TO authenticated;
GRANT SELECT ON public.referral_codes TO authenticated;
GRANT SELECT ON public.referrals TO authenticated;
GRANT SELECT ON public.remittance_rates TO authenticated;
GRANT SELECT ON public.reward_tiers TO authenticated;
GRANT SELECT ON public.reward_transactions TO authenticated;
GRANT SELECT, INSERT ON public.stellar_accounts TO authenticated;
GRANT SELECT, INSERT ON public.stellar_transactions TO authenticated;
GRANT SELECT ON public.stored_payment_methods TO authenticated;
GRANT SELECT ON public.transaction_fees TO authenticated;
GRANT SELECT ON public.transaction_queue TO authenticated;
GRANT SELECT ON public.transactions TO authenticated;
GRANT SELECT ON public.transfer_impact_metrics TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transfer_recipients TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transfer_templates TO authenticated;
GRANT SELECT ON public.two_factor_auth TO authenticated;
GRANT SELECT ON public.user_auth_methods TO authenticated;
GRANT SELECT ON public.user_feature_access TO authenticated;
GRANT SELECT ON public.user_rewards TO authenticated;
GRANT SELECT ON public.user_roles TO authenticated;
GRANT SELECT ON public.user_wallets TO authenticated;
GRANT SELECT ON public.verification_attempts TO authenticated;
GRANT SELECT ON public.verification_results TO authenticated;
GRANT SELECT ON public.wallet_balances TO authenticated;

CREATE POLICY "Users can view their own batch transfer items" ON public.batch_transfer_items FOR SELECT TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM public.batch_transfers
  WHERE ((batch_transfers.id = batch_transfer_items.batch_id) AND (batch_transfers.user_id = auth.uid())))));
CREATE POLICY "Users can view their own batch transfers" ON public.batch_transfers FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can create their own business profile" ON public.business_profiles FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can manage their business profile" ON public.business_profiles FOR ALL TO authenticated
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can update their own business profile" ON public.business_profiles FOR UPDATE TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own business profile" ON public.business_profiles FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can create their own chat messages" ON public.chat_messages FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can delete their own chat messages" ON public.chat_messages FOR DELETE TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own chat messages" ON public.chat_messages FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can delete their own contacts" ON public.contacts FOR DELETE TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can insert their own contacts" ON public.contacts FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can update their own contacts" ON public.contacts FOR UPDATE TO authenticated
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can view their own contacts" ON public.contacts FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can manage their currency alerts" ON public.currency_alerts FOR ALL TO authenticated
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Authenticated users can view early access features" ON public.early_access_features FOR SELECT TO authenticated
  USING ((auth.uid() IS NOT NULL));
CREATE POLICY "Authenticated users can view exchange rates" ON public.exchange_rates FOR SELECT TO authenticated
  USING ((auth.uid() IS NOT NULL));
CREATE POLICY "Users can view their own exchanges" ON public.exchanges FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Family members can view their groups" ON public.family_groups FOR SELECT TO authenticated
  USING (((auth.uid() = creator_id) OR (EXISTS ( SELECT 1
   FROM public.family_members fm
  WHERE ((fm.family_group_id = family_groups.id) AND (fm.user_id = auth.uid()))))));
CREATE POLICY "Family admins can manage members" ON public.family_members FOR SELECT TO authenticated
  USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.family_groups fg
  WHERE ((fg.id = family_members.family_group_id) AND (fg.creator_id = auth.uid()))))));
CREATE POLICY "Family members can view their memberships" ON public.family_members FOR SELECT TO authenticated
  USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.family_groups fg
  WHERE ((fg.id = family_members.family_group_id) AND (fg.creator_id = auth.uid()))))));
CREATE POLICY "Users can delete their own favorite recipients" ON public.favorite_recipients FOR DELETE TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can insert their own favorite recipients" ON public.favorite_recipients FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can update their own favorite recipients" ON public.favorite_recipients FOR UPDATE TO authenticated
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can view their own favorite recipients" ON public.favorite_recipients FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their feature access" ON public.feature_access FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Authenticated users can view feature tiers" ON public.feature_tiers FOR SELECT TO authenticated
  USING ((auth.uid() IS NOT NULL));
CREATE POLICY "Authenticated users can view fee structure" ON public.fee_structure FOR SELECT TO authenticated
  USING ((auth.uid() IS NOT NULL));
CREATE POLICY "Users can view their own funding transactions" ON public.funding_transactions FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own KYC verifications" ON public.kyc_verifications FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Admin orders access" ON public.orders FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));
CREATE POLICY "Users can view their own orders" ON public.orders FOR SELECT TO authenticated
  USING ((user_id = auth.uid()));
CREATE POLICY "Users can manage their own payment errors" ON public.payment_errors FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own payment intents" ON public.payment_intents FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own payment methods" ON public.payment_methods FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can create their own payment rules" ON public.payment_rules FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can delete their own payment rules" ON public.payment_rules FOR DELETE TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can update their own payment rules" ON public.payment_rules FOR UPDATE TO authenticated
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can view their own payment rules" ON public.payment_rules FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own payment transactions" ON public.payment_transactions FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Admins can read profiles for KYC verification" ON public.profiles FOR SELECT TO authenticated
  USING ((public.has_role(auth.uid(), 'admin'::public.app_role) AND (EXISTS ( SELECT 1
   FROM public.kyc_verifications kv
  WHERE (kv.user_id = profiles.id)))));
CREATE POLICY "Users can insert their own profile" ON public.profiles FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = id));
CREATE POLICY "Users can update their own profile" ON public.profiles FOR UPDATE TO authenticated
  USING ((auth.uid() = id))
  WITH CHECK ((auth.uid() = id));
CREATE POLICY "Users can view their own profile" ON public.profiles FOR SELECT TO authenticated
  USING ((auth.uid() = id));
CREATE POLICY "Users can manage their rate alerts" ON public.rate_alerts FOR ALL TO authenticated
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can view referral clicks for their codes" ON public.referral_clicks FOR SELECT TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM public.referral_codes rc
  WHERE ((rc.id = referral_clicks.referral_code_id) AND (rc.user_id = auth.uid())))));
CREATE POLICY "Users can view their own referral codes" ON public.referral_codes FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view referrals they're involved in" ON public.referrals FOR SELECT TO authenticated
  USING (((auth.uid() = referrer_id) OR (auth.uid() = referred_id)));
CREATE POLICY "Authenticated users can view remittance rates" ON public.remittance_rates FOR SELECT TO authenticated
  USING ((auth.uid() IS NOT NULL));
CREATE POLICY "Authenticated users can view reward tiers" ON public.reward_tiers FOR SELECT TO authenticated
  USING ((auth.uid() IS NOT NULL));
CREATE POLICY "Users can view their reward transactions" ON public.reward_transactions FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can insert their own stellar accounts" ON public.stellar_accounts FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can view their own stellar accounts" ON public.stellar_accounts FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can insert their own stellar transactions" ON public.stellar_transactions FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can view their own stellar transactions" ON public.stellar_transactions FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own payment methods" ON public.stored_payment_methods FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own transaction fees" ON public.transaction_fees FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can manage their own transaction queue" ON public.transaction_queue FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own transactions" ON public.transactions FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own impact metrics" ON public.transfer_impact_metrics FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own transfer metrics" ON public.transfer_impact_metrics FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can manage their recipients" ON public.transfer_recipients FOR ALL TO authenticated
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can manage their transfer templates" ON public.transfer_templates FOR ALL TO authenticated
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can only manage their own 2FA settings" ON public.two_factor_auth FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can only view their own 2FA settings" ON public.two_factor_auth FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own auth methods" ON public.user_auth_methods FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own feature access" ON public.user_feature_access FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Admin user rewards access" ON public.user_rewards FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));
CREATE POLICY "Users can view their own rewards" ON public.user_rewards FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own roles" ON public.user_roles FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own wallets" ON public.user_wallets FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own verification attempts" ON public.verification_attempts FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own verification results" ON public.verification_results FOR SELECT TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM public.verification_attempts
  WHERE ((verification_attempts.id = verification_results.attempt_id) AND (verification_attempts.user_id = auth.uid())))));
CREATE POLICY "Enable read access for authenticated users" ON public.wallet_balances FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own wallet balances" ON public.wallet_balances FOR SELECT TO authenticated
  USING ((auth.uid() = user_id));

-- Uploaded identity documents: private, each person only in their own folder.
INSERT INTO storage.buckets (id, name, public) VALUES ('kyc_documents', 'kyc_documents', false)
  ON CONFLICT (id) DO NOTHING;
CREATE POLICY "Users can delete their own kyc documents" ON storage.objects FOR DELETE TO authenticated
  USING (((bucket_id = 'kyc_documents'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
CREATE POLICY "Users can update their own kyc documents" ON storage.objects FOR UPDATE TO authenticated
  USING (((bucket_id = 'kyc_documents'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)))
  WITH CHECK (((bucket_id = 'kyc_documents'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
CREATE POLICY "Users can upload their own KYC documents" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'kyc_documents'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
CREATE POLICY "Users can view their own KYC documents" ON storage.objects FOR SELECT TO authenticated
  USING (((bucket_id = 'kyc_documents'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
