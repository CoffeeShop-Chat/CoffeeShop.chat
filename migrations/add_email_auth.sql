-- Add email authentication tables for regular users

-- Create user_credentials table for email-based authentication
CREATE TABLE IF NOT EXISTS user_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT, -- NULL for passwordless-only accounts
  email_verified BOOLEAN DEFAULT false,
  verification_token VARCHAR(64) UNIQUE,
  verification_token_expires_at TIMESTAMP,
  password_reset_token VARCHAR(64) UNIQUE,
  password_reset_token_expires_at TIMESTAMP,
  failed_login_attempts INTEGER DEFAULT 0,
  locked_until TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Create indexes for user_credentials
CREATE INDEX IF NOT EXISTS user_credentials_email_idx ON user_credentials(email);
CREATE INDEX IF NOT EXISTS user_credentials_user_id_idx ON user_credentials(user_id);
CREATE INDEX IF NOT EXISTS user_credentials_verification_token_idx ON user_credentials(verification_token);
CREATE INDEX IF NOT EXISTS user_credentials_password_reset_token_idx ON user_credentials(password_reset_token);

-- Create magic_link_tokens table for passwordless authentication
CREATE TABLE IF NOT EXISTS magic_link_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  used_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Create indexes for magic_link_tokens
CREATE INDEX IF NOT EXISTS magic_link_tokens_token_idx ON magic_link_tokens(token);
CREATE INDEX IF NOT EXISTS magic_link_tokens_user_id_idx ON magic_link_tokens(user_id);
CREATE INDEX IF NOT EXISTS magic_link_tokens_expires_at_idx ON magic_link_tokens(expires_at);
