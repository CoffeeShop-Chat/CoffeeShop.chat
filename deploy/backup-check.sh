#!/usr/bin/env bash
# Tells the operator when the nightly backup did not finish.
#   deploy/backup.sh writes the time of its last COMPLETE run (dump, upload,
#   read-back, prune) to $BACKUP_DIR/.last-success, and the time of a FAILED
#   run to $BACKUP_DIR/.last-failure. This script, run by cron half an hour
#   after the backup, sends one email when
#     - the last run failed (a failure newer than the last complete run), or
#     - no run completed in the last 24 hours (the job never started), or
#     - no complete run is recorded at all.
#   It repeats every night until a backup completes again.
#     --test   send a test email whatever the state, to see that mail arrives
#
#   Schedule it LESS THAN AN HOUR after the backup starts. The 24 hours are
#   measured when the check runs: after a night on which the backup never
#   started, the note of the night before is then a little over 24 hours old.
#
# Reads RESEND_API_KEY, FROM_EMAIL and BACKUP_ALERT_EMAIL (else
# MODERATION_ALERT_EMAIL; several addresses separated by commas) from
# .env.production. Prints no setting's value.
#   BACKUP_MAX_AGE_HOURS   how old the last complete run may be (default 24)
#
# Exit codes: 0 fine (or test sent) · 1 alert sent · 3 alert needed but the mail
# settings are missing · 4 alert needed but the email could not be sent.
#
# What it cannot see: a server that is down (an outside uptime monitor covers
# that) and a mail service that is down.
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-/opt/geowhisper}"
ENV_FILE="$APP_DIR/.env.production"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
STAMP="$BACKUP_DIR/.last-success"
FAILED="$BACKUP_DIR/.last-failure"
MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-24}"
RESEND_URL="${RESEND_URL:-https://api.resend.com/emails}"
MODE="${1:-}"

# One KEY=value line from the env file, without surrounding quotes. Nothing is
# executed and nothing is echoed; a missing key reads as empty.
env_value() {
  { grep -E "^$1=" "$ENV_FILE" || true; } | tail -n 1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]\$//"
}
json_escape() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

now=$(date -u +%s)
last=""
subject="CoffeeShop backup problem"
problem=""
if [ "$MODE" = "--test" ]; then
  subject="CoffeeShop backup alert: test"
  problem="This is a test. Nothing is wrong: someone asked to see that a backup alert arrives."
elif [ ! -s "$STAMP" ]; then
  problem="No completed backup is recorded on the server."
else
  last="$(cat "$STAMP")"
  failed=""
  [ -s "$FAILED" ] && failed="$(cat "$FAILED")"
  case "$failed" in ''|*[!0-9]*) failed="" ;; esac
  case "$last" in
    ''|*[!0-9]*)
      problem="The record of the last completed backup is unreadable." ;;
    *)
      if [ -n "$failed" ] && [ "$failed" -gt "$last" ]; then
        problem="The last backup run failed. The last completed backup is $(( (now - last) / 3600 )) hours old."
      elif [ $(( now - last )) -gt $(( MAX_AGE_HOURS * 3600 )) ]; then
        problem="The last completed backup is $(( (now - last) / 3600 )) hours old (limit: $MAX_AGE_HOURS)."
      fi ;;
  esac
fi

if [ -z "$problem" ]; then
  echo "backup check: ok (last completed backup $(( (now - last) / 3600 )) h ago)"
  exit 0
fi
echo "backup check: ALERT: $problem"

KEY="$(env_value RESEND_API_KEY)"
FROM="$(env_value FROM_EMAIL)"
TO="$(env_value BACKUP_ALERT_EMAIL)"
[ -n "$TO" ] || TO="$(env_value MODERATION_ALERT_EMAIL)"
if [ -z "$KEY" ] || [ -z "$FROM" ] || [ -z "$TO" ]; then
  echo "ERROR: cannot send the alert. RESEND_API_KEY, FROM_EMAIL and BACKUP_ALERT_EMAIL (or MODERATION_ALERT_EMAIL) must be set in the server's settings file." >&2
  exit 3
fi

recipients=""
IFS=',' read -ra ADDRESSES <<< "$TO"
for address in "${ADDRESSES[@]}"; do
  address="$(printf '%s' "$address" | tr -d '[:space:]')"
  [ -n "$address" ] || continue
  recipients="$recipients${recipients:+,}\"$(json_escape "$address")\""
done

BODY="$(mktemp)"
trap 'rm -f "$BODY"' EXIT
printf '{"from":"CoffeeShop backups <%s>","to":[%s],"subject":"%s","text":"%s"}' \
  "$(json_escape "$FROM")" "$recipients" "$subject" \
  "$(json_escape "$problem Look at backups/backup.log on the server. This check runs every night after the backup.")" > "$BODY"

# The key reaches curl on standard input, never on the command line, where any
# process list would show it.
if printf 'header = "Authorization: Bearer %s"\n' "$KEY" | curl --silent --show-error --fail --max-time 30 \
     --config - --header 'Content-Type: application/json' --data @"$BODY" "$RESEND_URL" >/dev/null; then
  echo "backup check: alert sent"
else
  echo "ERROR: the alert email could not be sent." >&2
  exit 4
fi
[ "$MODE" = "--test" ] && exit 0
exit 1
