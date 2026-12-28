CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_passwords (
  username text PRIMARY KEY,
  account_id uuid UNIQUE NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  salt bytea NOT NULL,
  verifier bytea NOT NULL
);

CREATE TABLE IF NOT EXISTS verified_emails (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  email text UNIQUE NOT NULL, verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mail_codes (
  account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK(purpose IN ('verify','reset')),
  email text NOT NULL, digest text NOT NULL, attempts integer NOT NULL DEFAULT 0,
  expires timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
  PRIMARY KEY(account_id,purpose)
);

CREATE TABLE IF NOT EXISTS auth_passkeys (
  credential_id text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  public_key text NOT NULL,
  last_counter bigint NOT NULL CHECK (last_counter >= 0),
  rp text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS passkeys_account_idx ON auth_passkeys(account_id);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  origin text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '14 days')
);
CREATE INDEX IF NOT EXISTS sessions_account_idx ON auth_sessions(account_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_flows (
  token_hash text PRIMARY KEY,
  origin text NOT NULL,
  action text NOT NULL CHECK (action IN ('register','login')),
  challenge text NOT NULL,
  account_id uuid,
  name text,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '3 minutes')
);
CREATE INDEX IF NOT EXISTS flows_expiry_idx ON auth_flows(expires_at);

CREATE TABLE IF NOT EXISTS auth_limits (
  bucket text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS limits_expiry_idx ON auth_limits(expires_at);
