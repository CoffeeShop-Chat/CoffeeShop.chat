import { sql } from "drizzle-orm";
import { db } from "../db";

// Existing installations may use either a Drizzle or a hand-written FK name.
// Backfill once, even when db:push already removed the FK. Never recreate
// expired evidence on reboot. Post deletion and backfill must not interleave.
export async function preservePostReports(): Promise<void> {
  await db.execute(sql`
    DO $$
    DECLARE fk_name text;
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013008);
      CREATE TABLE IF NOT EXISTS app_migrations (
        name varchar PRIMARY KEY, applied_at timestamp NOT NULL DEFAULT now()
      );
      IF EXISTS (SELECT 1 FROM app_migrations WHERE name = 'preserve_post_reports') THEN
        RETURN;
      END IF;

      LOCK TABLE posts IN SHARE MODE;
      LOCK TABLE post_reports IN ACCESS EXCLUSIVE MODE;
      INSERT INTO report_evidence
        (report_id, message_id, sender_id, content, message_type, message_created_at)
      SELECT r.id, p.id, p.user_id, p.content, 'post', COALESCE(p.created_at, r.report_timestamp)
      FROM post_reports r JOIN posts p ON p.id = r.post_id
      WHERE (r.status = 'pending' OR r.reviewed_at >= now() - interval '90 days')
        AND NOT EXISTS (SELECT 1 FROM report_evidence e WHERE e.report_id = r.id);

      FOR fk_name IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'post_reports'::regclass AND confrelid = 'posts'::regclass
          AND contype = 'f'
          AND conkey = ARRAY[(SELECT attnum FROM pg_attribute
            WHERE attrelid = 'post_reports'::regclass AND attname = 'post_id')]
      LOOP
        EXECUTE format('ALTER TABLE post_reports DROP CONSTRAINT %I', fk_name);
      END LOOP;
      INSERT INTO app_migrations (name) VALUES ('preserve_post_reports');
    END $$;
  `);
}
