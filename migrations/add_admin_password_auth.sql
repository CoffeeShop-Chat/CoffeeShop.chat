-- Add password authentication columns to admins table
ALTER TABLE admins
ADD COLUMN IF NOT EXISTS email VARCHAR(255) UNIQUE NOT NULL DEFAULT '',
ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT '',
ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN DEFAULT true NOT NULL,
ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER DEFAULT 0 NOT NULL,
ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP,
ADD COLUMN IF NOT EXISTS last_login TIMESTAMP;

-- Create index for email lookups
CREATE INDEX IF NOT EXISTS admins_email_idx ON admins(email);

-- Create admin_sessions table (separate from regular user sessions)
CREATE TABLE IF NOT EXISTS admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  session_token TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL
);

-- Create indexes for admin_sessions
CREATE INDEX IF NOT EXISTS admin_sessions_admin_id_idx ON admin_sessions(admin_id);
CREATE INDEX IF NOT EXISTS admin_sessions_session_token_idx ON admin_sessions(session_token);
CREATE INDEX IF NOT EXISTS admin_sessions_expires_at_idx ON admin_sessions(expires_at);

-- Create admin_password_reset_tokens table
CREATE TABLE IF NOT EXISTS admin_password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  used_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL
);

-- Create indexes for admin_password_reset_tokens
CREATE INDEX IF NOT EXISTS admin_password_reset_tokens_admin_id_idx ON admin_password_reset_tokens(admin_id);
CREATE INDEX IF NOT EXISTS admin_password_reset_tokens_token_idx ON admin_password_reset_tokens(token);
CREATE INDEX IF NOT EXISTS admin_password_reset_tokens_expires_at_idx ON admin_password_reset_tokens(expires_at);
