import { sql } from "drizzle-orm";
import { withoutReviewer } from "../reviewEscalation";
import { activeSuper } from "../accessRequests";
import { readinessTasks } from "../reviewerReadiness";

// Installed inside addSafetyTables' startup transaction. Staff eligibility can
// also change outside the app (e.g. operator tools), so record changes at source.
export const reviewCoverageMigration = sql`
  CREATE TABLE IF NOT EXISTS incident_review_coverage (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id uuid NOT NULL REFERENCES incident_follow_up_reviews(id) ON DELETE CASCADE,
    started_at timestamptz NOT NULL, ended_at timestamptz, covered boolean NOT NULL,
    CONSTRAINT incident_coverage_dates CHECK (ended_at >= started_at)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS incident_coverage_open_idx ON incident_review_coverage(review_id)
    WHERE ended_at IS NULL;
  CREATE INDEX IF NOT EXISTS incident_coverage_history_idx ON incident_review_coverage(review_id,started_at);

  CREATE OR REPLACE FUNCTION sync_incident_review_coverage(target uuid, submitted timestamptz)
  RETURNS void LANGUAGE plpgsql AS $sync$
  DECLARE
    change_at timestamptz;
    item record;
  BEGIN
    PERFORM pg_advisory_xact_lock(8472013013);
    change_at := coalesce(submitted, clock_timestamp());
    FOR item IN
      SELECT r.id, NOT ${withoutReviewer} AS covered, c.id AS previous,
        greatest(change_at, c.started_at, r.submitted_at) AS boundary
      FROM incident_follow_up_reviews r
      JOIN incident_follow_ups t ON t.id=r.task_id
      LEFT JOIN incident_review_coverage c ON c.review_id=r.id AND c.ended_at IS NULL
      WHERE r.decision IS NULL AND t.high_risk AND t.completed_at IS NULL
        AND (target IS NULL OR r.id=target)
        AND c.covered IS DISTINCT FROM (NOT ${withoutReviewer})
    LOOP
      UPDATE incident_review_coverage SET ended_at=item.boundary WHERE id=item.previous;
      INSERT INTO incident_review_coverage(review_id,started_at,covered)
        VALUES (item.id,item.boundary,item.covered);
    END LOOP;
  END $sync$;

  CREATE OR REPLACE FUNCTION track_incident_review_coverage()
  RETURNS trigger LANGUAGE plpgsql AS $track$
  BEGIN
    IF TG_TABLE_NAME = 'admins' THEN
      PERFORM sync_incident_review_coverage(NULL,NULL);
    ELSIF NEW.decision IS NULL THEN
      PERFORM sync_incident_review_coverage(NEW.id,NEW.submitted_at);
    ELSE
      PERFORM pg_advisory_xact_lock(8472013013);
      UPDATE incident_review_coverage SET ended_at=greatest(started_at,NEW.reviewed_at)
        WHERE review_id=NEW.id AND ended_at IS NULL;
    END IF;
    RETURN NULL;
  END $track$;

  -- Operators may change the roster directly. Warn in their SQL session
  -- without exposing task content or vetoing an emergency change.
  CREATE OR REPLACE FUNCTION warn_incident_reviewer_loss()
  RETURNS trigger LANGUAGE plpgsql AS $warn$
  DECLARE
    pending_count integer;
    upcoming_count integer;
  BEGIN
    IF TG_OP = 'UPDATE' THEN
      IF ${activeSuper(sql`NEW`)} THEN RETURN NEW; END IF;
    END IF;
    BEGIN
      WITH ${readinessTasks}
      SELECT count(*) FILTER (WHERE waiting), count(*) FILTER (WHERE NOT waiting AND assigned)
      INTO pending_count, upcoming_count FROM work WHERE candidates=ARRAY[OLD.id];
      IF pending_count + upcoming_count > 0 THEN
        RAISE WARNING 'This change removes the only independent reviewer. Pending reviews affected: %. Unsubmitted tasks affected: %. Arrange another eligible super admin.', pending_count, upcoming_count;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Could not check independent reviewer coverage. Check reviewer readiness after the change.';
    END;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END $warn$;

  DROP TRIGGER IF EXISTS incident_reviewer_loss_warning ON admins;
  CREATE TRIGGER incident_reviewer_loss_warning
    BEFORE DELETE OR UPDATE OF role,suspended_at,two_step_enabled_at ON admins
    FOR EACH ROW WHEN (${activeSuper(sql`OLD`)})
    EXECUTE FUNCTION warn_incident_reviewer_loss();

  DROP TRIGGER IF EXISTS incident_coverage_staff ON admins;
  CREATE TRIGGER incident_coverage_staff
    AFTER INSERT OR DELETE OR UPDATE OF role,user_id,suspended_at,two_step_enabled_at ON admins
    FOR EACH STATEMENT EXECUTE FUNCTION track_incident_review_coverage();
  DROP TRIGGER IF EXISTS incident_coverage_review ON incident_follow_up_reviews;
  CREATE TRIGGER incident_coverage_review
    AFTER INSERT OR UPDATE OF decision ON incident_follow_up_reviews
    FOR EACH ROW EXECUTE FUNCTION track_incident_review_coverage();

  -- A pre-existing wait has no reliable roster history before rollout.
  PERFORM sync_incident_review_coverage(NULL,NULL);
`;
