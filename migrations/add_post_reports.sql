-- Create post_reports table for content moderation
CREATE TABLE IF NOT EXISTS post_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  custom_reason text,
  report_timestamp timestamp NOT NULL DEFAULT NOW(),
  created_at timestamp DEFAULT NOW(),
  status varchar(20) NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamp,
  admin_notes text
);

-- Create indexes for efficient querying
CREATE INDEX IF NOT EXISTS post_reports_status_idx ON post_reports(status);
CREATE INDEX IF NOT EXISTS post_reports_post_id_idx ON post_reports(post_id);
CREATE INDEX IF NOT EXISTS post_reports_reporter_id_idx ON post_reports(reporter_id);

-- Prevent duplicate reports of the same post by the same user
CREATE UNIQUE INDEX IF NOT EXISTS post_reports_unique_reporter_post ON post_reports(reporter_id, post_id) WHERE status = 'pending';
