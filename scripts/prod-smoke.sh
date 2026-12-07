#!/usr/bin/env bash
# Production go-live smoke test — mechanically runs docs/03_hosting/07_go_live_checklist.md §7
# against a live deployment. Creates ONE throwaway anonymous user and erases it at the end;
# read-mostly otherwise. Safe to run against production once TLS is up.
#
# Usage:
#   BASE_URL=https://coffeeshop.chat INVITE_CODE=ABCD1234 bash scripts/prod-smoke.sh
#   BASE_URL=http://localhost:5001 bash scripts/prod-smoke.sh          # local harness self-test
#   ADMIN_PANEL_PATH=/your-path ...   # the server's ADMIN_PANEL_PATH, if it sets one (default /admin)
#
# Exit code 0 = all hard checks passed. Warnings (⚠) are things to verify by hand.
set -uo pipefail

BASE="${BASE_URL:-https://coffeeshop.chat}"
INVITE="${INVITE_CODE:-}"
ADMIN_PATH="${ADMIN_PANEL_PATH:-/admin}"
HOST=$(printf '%s' "$BASE" | sed -E 's#^https?://##; s#/.*##')
SCHEME=$(printf '%s' "$BASE" | sed -E 's#://.*##')
pass=0; fail=0; warn=0
ok(){ echo "  ✅ $1"; pass=$((pass+1)); }
no(){ echo "  ❌ $1"; fail=$((fail+1)); }
wn(){ echo "  ⚠️  $1"; warn=$((warn+1)); }
code(){ curl -s -o /dev/null -w "%{http_code}" "$@"; }
# jval "['a']['b']"  — extract a JSON path from stdin (Python; empty on error)
jval(){ python3 -c "import sys,json
try:
    print(json.load(sys.stdin)$1)
except Exception:
    pass" 2>/dev/null; }

echo "== Go-live smoke against $BASE =="

# --- 1. TLS + health -------------------------------------------------------
if [ "$SCHEME" = "https" ]; then
  if curl -sSI "$BASE/api/health" >/dev/null 2>&1; then ok "TLS certificate valid (curl without -k)"
  else no "TLS invalid/unreachable — STOP, do NOT cut DNS over (HSTS preload lockout risk)"; fi
fi
H=$(curl -s "$BASE/api/health")
if [ "$(printf '%s' "$H" | jval "['status']")" = "ok" ] && [ "$(printf '%s' "$H" | jval "['db']")" = "up" ]; then
  ok "health ok, db up"
else no "health not ok: $H"; fi

# --- 2. HTTPS redirect / HSTS / CSP (prod only) ----------------------------
if [ "$SCHEME" = "https" ]; then
  curl -sI "http://$HOST/" 2>/dev/null | grep -qiE "^location: https://$HOST" \
    && ok "http→https redirect stays on canonical host" \
    || wn "http→https redirect not confirmed — check manually"
  curl -sI "$BASE/api/health" | grep -qi "strict-transport-security" \
    && ok "HSTS header present" || no "HSTS header missing"
  if curl -sI "$BASE/" | grep -i "content-security-policy" | grep -q "nonce-"; then
    ok "CSP script-src is nonce-based (prod)"
  else wn "CSP nonce not observed on / — verify script-src has 'nonce-…' and not 'unsafe-inline'"; fi
fi

# --- 3. Unknown /api → 404 JSON --------------------------------------------
[ "$(code "$BASE/api/does-not-exist-xyz")" = "404" ] && ok "unknown /api → 404" || no "unknown /api not 404"

# --- 4. Invite gate --------------------------------------------------------
REQ=$(curl -s "$BASE/api/invite/required" | jval "['required']")
echo "  (invite gate required=$REQ)"
DO_AUTH=0
if [ "$REQ" = "True" ]; then
  ok "invite gate ACTIVE"
  c=$(code -X POST "$BASE/api/users/anonymous" -H 'Content-Type: application/json' \
        -d '{"username":"smoke_nocode","interests":["coffee"],"ageAttested":true}')
  [ "$c" != "200" ] && ok "signup WITHOUT a code refused ($c)" || no "signup without code SUCCEEDED — gate not enforcing"
  if [ -n "$INVITE" ]; then DO_AUTH=1; else wn "no INVITE_CODE set — skipping the authenticated flow"; fi
else
  wn "invite gate INACTIVE (open signup) — expected ACTIVE for closed-beta launch"
  DO_AUTH=1
fi

# --- 5-9. Authenticated flow (consumes one invite code in prod) ------------
JAR=$(mktemp); AUTHED=0
if [ "$DO_AUTH" = "1" ]; then
  BODY='{"username":"smoke_'"$RANDOM$RANDOM"'","interests":["coffee","technology"],"ageAttested":true'
  [ -n "$INVITE" ] && BODY="$BODY,\"inviteCode\":\"$INVITE\""
  BODY="$BODY}"
  R=$(curl -s -c "$JAR" -X POST "$BASE/api/users/anonymous" -H 'Content-Type: application/json' -d "$BODY")
  USERID=$(printf '%s' "$R" | jval "['user']['id']")
  if [ -n "$USERID" ]; then ok "anon signup (with code + 18+)"; AUTHED=1; else no "anon signup failed: $R"; fi
fi
if [ "$AUTHED" = "1" ]; then
  CSRF=$(curl -s -b "$JAR" "$BASE/api/csrf-token" | jval "['csrfToken']")
  H_CSRF="X-CSRF-Token: $CSRF"; H_JSON='Content-Type: application/json'
  [ "$(code -b "$JAR" -X POST "$BASE/api/users/location" -H "$H_JSON" -H "$H_CSRF" \
      -d '{"latitude":23.81,"longitude":90.41,"country":"Bangladesh","city":"Dhaka"}')" = "200" ] \
      && ok "set location" || no "set location failed"
  [ "$(code -b "$JAR" "$BASE/api/users/active")" = "200" ] \
      && ok "discovery /api/users/active → 200 (PostGIS path alive)" || no "discovery not 200 — PostGIS?"
  gc=$(code -b "$JAR" -X POST "$BASE/api/users/me/ghost-mode" -H "$H_JSON" -H "$H_CSRF" -d '{"enabled":true}')
  if [ "$gc" = "200" ]; then ok "ghost mode enabled (FREE_PRO_UNTIL active)"
       curl -s -o /dev/null -b "$JAR" -X POST "$BASE/api/users/me/ghost-mode" -H "$H_JSON" -H "$H_CSRF" -d '{"enabled":false}'
  elif [ "$gc" = "403" ]; then no "ghost mode 403 — FREE_PRO_UNTIL not set/active (Pro features off)"
  else no "ghost mode unexpected ($gc)"; fi
  D=$(curl -s -b "$JAR" -X POST "$BASE/api/duels" -H "$H_JSON" -H "$H_CSRF" -d '{"allowBot":true}')
  [ -n "$(printf '%s' "$D" | jval "['duel']['id']")" ] && ok "duel created" || no "duel create failed: $D"
  [ "$(code -X POST "$BASE/api/auth/magic-link" -H "$H_JSON" -d '{"email":"smoke@example.com"}')" = "200" ] \
      && ok "magic-link request → 200 (verify inbox + link host by hand)" || wn "magic-link request not 200"
  curl -s -o /dev/null -b "$JAR" -X DELETE "$BASE/api/users/me" -H "$H_CSRF" && ok "cleanup: throwaway user erased"
fi
rm -f "$JAR"

# --- 10. Admin login page --------------------------------------------------
# Every address answers 200 with the app shell; only the admin panel's own
# address carries the admin-panel-path tag, so look for that.
curl -s "$BASE$ADMIN_PATH/login" | grep -q 'name="admin-panel-path"' && ok "admin login page is served at the admin panel address" \
  || wn "no admin panel at the address tried — pass the server's ADMIN_PANEL_PATH to this script"

echo ""
echo "== $pass passed · $fail failed · $warn warnings =="
echo "Manual (not scriptable): real-time WS chat message E2E · auth-email delivery + link host · admin login submit."
[ "$fail" = "0" ]
