-- Add SupportBot tables for FAQ, bug reports, and feature requests

CREATE TABLE IF NOT EXISTS "support_faq_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "question" text NOT NULL,
  "answer" text NOT NULL,
  "category" varchar(50) NOT NULL,
  "keywords" text[] NOT NULL,
  "is_active" boolean DEFAULT true,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "faq_category_idx" ON "support_faq_entries"("category", "is_active");

CREATE TABLE IF NOT EXISTS "support_bug_reports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "description" text NOT NULL,
  "status" varchar(20) DEFAULT 'pending',
  "priority" varchar(20) DEFAULT 'medium',
  "admin_notes" text,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now(),
  "resolved_at" timestamp
);

CREATE INDEX IF NOT EXISTS "bug_reports_user_idx" ON "support_bug_reports"("user_id");
CREATE INDEX IF NOT EXISTS "bug_reports_status_idx" ON "support_bug_reports"("status", "created_at");

CREATE TABLE IF NOT EXISTS "support_feature_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "description" text NOT NULL,
  "status" varchar(20) DEFAULT 'pending',
  "priority" varchar(20) DEFAULT 'medium',
  "votes" integer DEFAULT 0,
  "admin_notes" text,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now(),
  "completed_at" timestamp
);

CREATE INDEX IF NOT EXISTS "feature_requests_user_idx" ON "support_feature_requests"("user_id");
CREATE INDEX IF NOT EXISTS "feature_requests_status_idx" ON "support_feature_requests"("status", "created_at");
