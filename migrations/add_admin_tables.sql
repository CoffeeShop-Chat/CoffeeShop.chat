-- Add status, reviewedBy, reviewedAt, and adminNotes columns to user_reports table
ALTER TABLE user_reports
ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'pending' NOT NULL,
ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id),
ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP,
ADD COLUMN IF NOT EXISTS admin_notes TEXT;

-- Create indexes for user_reports
CREATE INDEX IF NOT EXISTS user_reports_status_idx ON user_reports(status);
CREATE INDEX IF NOT EXISTS user_reports_reported_user_idx ON user_reports(reported_user_id);

-- Create admins table
CREATE TABLE IF NOT EXISTS admins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL DEFAULT 'moderator',
  created_at TIMESTAMP DEFAULT NOW(),
  created_by UUID REFERENCES users(id)
);

-- Create indexes for admins
CREATE INDEX IF NOT EXISTS admins_user_id_idx ON admins(user_id);
CREATE INDEX IF NOT EXISTS admins_role_idx ON admins(role);

-- Create banned_users table
CREATE TABLE IF NOT EXISTS banned_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  banned_by UUID NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  banned_at TIMESTAMP DEFAULT NOW() NOT NULL,
  expires_at TIMESTAMP,
  is_active BOOLEAN DEFAULT true NOT NULL
);

-- Create indexes for banned_users
CREATE INDEX IF NOT EXISTS banned_users_user_id_idx ON banned_users(user_id);
CREATE INDEX IF NOT EXISTS banned_users_is_active_idx ON banned_users(is_active);

-- Create admin_action_logs table
CREATE TABLE IF NOT EXISTS admin_action_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES users(id),
  action VARCHAR(50) NOT NULL,
  target_type VARCHAR(20) NOT NULL,
  target_id UUID NOT NULL,
  details JSONB,
  ip_address TEXT,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL
);

-- Create indexes for admin_action_logs
CREATE INDEX IF NOT EXISTS admin_action_logs_admin_id_idx ON admin_action_logs(admin_id);
CREATE INDEX IF NOT EXISTS admin_action_logs_action_idx ON admin_action_logs(action);
CREATE INDEX IF NOT EXISTS admin_action_logs_created_at_idx ON admin_action_logs(created_at);
