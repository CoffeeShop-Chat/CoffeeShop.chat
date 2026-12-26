#!/usr/bin/env bash
# Go-live smoke test: runs docs/03_hosting/07_go_live_checklist.md §7 against a
# live deployment. Creates ONE throwaway anonymous user and erases it at the
# end; read-mostly otherwise.
#
# Usage:
#   BASE_URL=https://coffeeshop.chat EXPECT_RULE=code INVITE_CODE=ABCD-1234 bash scripts/prod-smoke.sh
#   BASE_URL=http://localhost:5001 EXPECT_RULE=open bash scripts/prod-smoke.sh     # a local server
#
#   EXPECT_RULE       required: the joining rule the server is meant to have
#                     (open | code | nearby | nearby_or_code). The run fails when
#                     the server's rule is a different one.
#   INVITE_CODE       an unused invite code; needed whenever the rule uses codes.
#                     The run consumes it.
#   ADMIN_PANEL_PATH  the server's ADMIN_PANEL_PATH, if it sets one (default /admin).
#   PROFILE           release | local. Default: release for an https address,
#                     local otherwise. A release run also requires HSTS, a
#                     nonce-based CSP and the admin page.
#
# Exit code: 0 = every check ran and passed.
#            1 = a check failed.
#            2 = incomplete: an input was missing, so a required check did not run.
# Only an exact expected answer passes. A network failure, a rate limit (429), a
# redirect or a server error is a failed check, never a "refusal".
set -uo pipefail

BASE="${BASE_URL:-https://coffeeshop.chat}"
BASE="${BASE%/}"
EXPECT="${EXPECT_RULE:-}"
INVITE="${INVITE_CODE:-}"
ADMIN_PATH="${ADMIN_PANEL_PATH:-/admin}"
HOST=$(printf '%s' "$BASE" | sed -E 's#^https?://##; s#/.*##')
SCHEME=$(printf '%s' "$BASE" | sed -E 's#://.*##')
PROFILE="${PROFILE:-$([ "$SCHEME" = "https" ] && echo release || echo local)}"

case "$EXPECT" in
  open|code|nearby|nearby_or_code) ;;
  *)
    echo "EXPECT_RULE is required: the joining rule this server is meant to have" >&2
    echo "(open | code | nearby | nearby_or_code). Nothing was checked." >&2
    exit 2
    ;;
esac
case "$PROFILE" in
  release|local) ;;
  *) echo "PROFILE must be release or local (got: $PROFILE). Nothing was checked." >&2; exit 2 ;;
esac

pass=0; fail=0; warn=0; incomplete=0
ok(){ echo "  ✅ $1"; pass=$((pass+1)); }
no(){ echo "  ❌ $1"; fail=$((fail+1)); }
wn(){ echo "  ⚠️  $1"; warn=$((warn+1)); }
missing(){ echo "  ⏸  NOT RUN: $1"; incomplete=$((incomplete+1)); }
# In a release run a missing control is a failure; locally it is only noted.
release_no(){ if [ "$PROFILE" = "release" ]; then no "$1"; else wn "$1 (local run: not required)"; fi; }

WORK=$(mktemp -d)
JAR="$WORK/jar"; PROBE_JAR="$WORK/probe-jar"; BODY="$WORK/body"
STATUS=000; CSRF=""; USERID=""; CREATED=0; ERASE_TRIED=0

# call METHOD PATH [curl args…] — sets STATUS (000 when the server was not
# reached) and leaves the answer's body in $BODY.
call(){
  local method="$1" url="$2"; shift 2
  : > "$BODY"
  STATUS=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 20 -X "$method" "$BASE$url" "$@" 2>/dev/null) || STATUS=000
  [ -n "$STATUS" ] || STATUS=000
}
# field "['a']['b']" — a JSON path from the last body; empty when absent or not JSON.
field(){ python3 -c "import sys,json
try:
    v = json.load(open(sys.argv[1]))$1
    print('' if v is None else v)
except Exception:
    pass" "$BODY" 2>/dev/null; }
# Erase the throwaway user. Returns 0 only when the server confirmed the
# deletion AND the session no longer works.
erase(){
  ERASE_TRIED=1
  call DELETE /api/users/me -b "$JAR" -H "X-CSRF-Token: $CSRF"
  if [ "$STATUS" != "200" ]; then
    no "could not erase the throwaway user (delete answered $STATUS) — remove account $USERID by hand"
    return 1
  fi
  call GET /api/users/me -b "$JAR"
  if [ "$STATUS" != "401" ]; then
    no "still signed in after deletion (own profile answered $STATUS) — check account $USERID by hand"
    return 1
  fi
  CREATED=0
  ok "cleanup: throwaway user erased, and its session no longer works"
}
# If the run is interrupted after the account was made, still try to erase it.
finish(){
  if [ "$CREATED" = "1" ] && [ "$ERASE_TRIED" = "0" ]; then
    echo "  (interrupted: erasing the throwaway user)"
    erase || true
  fi
  rm -rf "$WORK"
}
trap finish EXIT

echo "== Go-live smoke against $BASE (profile: $PROFILE, expected rule: $EXPECT) =="

# --- 1. TLS + health -------------------------------------------------------
if [ "$SCHEME" = "https" ]; then
  if curl -sS -o /dev/null --max-time 20 "$BASE/api/health" 2>/dev/null; then ok "TLS certificate valid (curl without -k)"
  else no "TLS invalid/unreachable — STOP, do NOT cut DNS over (HSTS preload lockout risk)"; fi
fi
call GET /api/health
if [ "$STATUS" = "200" ] && [ "$(field "['status']")" = "ok" ] && [ "$(field "['db']")" = "up" ]; then
  ok "health ok, db up"
else
  no "health not ok (answered $STATUS)"
fi

# --- 2. HTTPS redirect / HSTS / CSP ----------------------------------------
if [ "$SCHEME" = "https" ]; then
  if curl -sI --max-time 20 "http://$HOST/" 2>/dev/null | grep -qiE "^location: https://$HOST"; then
    ok "http→https redirect stays on the canonical host"
  else
    release_no "http→https redirect not seen"
  fi
fi
if curl -sI --max-time 20 "$BASE/api/health" 2>/dev/null | grep -qi "^strict-transport-security:"; then
  ok "HSTS header present"
else
  release_no "HSTS header missing"
fi
if curl -sI --max-time 20 "$BASE/" 2>/dev/null | grep -i "^content-security-policy:" | grep -q "nonce-"; then
  ok "CSP script-src is nonce-based"
else
  release_no "CSP without a nonce on / — script-src must carry 'nonce-…', not 'unsafe-inline'"
fi

# --- 3. Unknown /api → 404 -------------------------------------------------
call GET /api/does-not-exist-xyz
if [ "$STATUS" = "404" ]; then ok "unknown /api → 404"; else no "unknown /api answered $STATUS, expected 404"; fi

# --- 4. Joining rule -------------------------------------------------------
call GET /api/join/policy
RULE=$(field "['rule']")
RULE_OK=0
if [ "$STATUS" = "200" ] && [ "$RULE" = "$EXPECT" ]; then
  ok "joining rule is \"$RULE\""
  RULE_OK=1
elif [ "$STATUS" = "200" ] && [ -n "$RULE" ]; then
  no "joining rule is \"$RULE\", expected \"$EXPECT\" — no account was created"
else
  no "could not read the joining rule (answered $STATUS)"
fi

# A sign-up that brings no proof must be refused with the rule's own answer.
RANDOM_PART=$(printf '%06d' $(( (RANDOM * 32768 + RANDOM) % 1000000 )))
if [ "$RULE_OK" = "1" ] && [ "$EXPECT" != "open" ]; then
  case "$EXPECT" in
    code) WANT="JOIN_CODE_REQUIRED" ;;
    nearby) WANT="JOIN_NOT_NEARBY" ;;
    nearby_or_code) WANT="JOIN_NEARBY_OR_CODE_REQUIRED" ;;
  esac
  call POST /api/users/anonymous -c "$PROBE_JAR" -H 'Content-Type: application/json' \
    -d '{"username":"probe_'"$RANDOM_PART"'","interests":["Technology"],"ageAttested":true}'
  GOT=$(field "['code']")
  if [ "$STATUS" = "403" ] && [ "$GOT" = "$WANT" ]; then
    ok "sign-up without proof refused (403 $WANT)"
  elif [ "$STATUS" = "200" ]; then
    no "sign-up without a code SUCCEEDED — the rule is not enforced"
    # That account is real: erase it.
    PROBE_ID=$(field "['user']['id']")
    PROBE_CSRF=$(curl -s --max-time 20 -b "$PROBE_JAR" "$BASE/api/csrf-token" | python3 -c "import sys,json
try: print(json.load(sys.stdin)['csrfToken'])
except Exception: pass" 2>/dev/null)
    PROBE_DEL=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -b "$PROBE_JAR" -X DELETE "$BASE/api/users/me" -H "X-CSRF-Token: $PROBE_CSRF" 2>/dev/null)
    [ "$PROBE_DEL" = "200" ] || no "could not erase the account that sign-up made — remove account $PROBE_ID by hand"
  else
    no "sign-up without a code answered $STATUS${GOT:+ ($GOT)}, expected 403 $WANT — that is not a refusal"
  fi
fi

# --- 5-9. Signed-in checks (consume one invite code where the rule uses them)
RUN_SIGNED_IN=0
if [ "$RULE_OK" = "1" ]; then
  case "$EXPECT" in
    open) RUN_SIGNED_IN=1 ;;
    code|nearby_or_code)
      if [ -n "$INVITE" ]; then RUN_SIGNED_IN=1
      else missing "the signed-in checks need INVITE_CODE on a server whose rule is \"$EXPECT\""; fi ;;
    nearby)
      missing "the signed-in checks cannot run from a script under the \"nearby\" rule — do them by hand at the venue" ;;
  esac
fi

if [ "$RUN_SIGNED_IN" = "1" ]; then
  SIGNUP='{"username":"smoke_'"$RANDOM_PART"'","interests":["Technology","Travel"],"ageAttested":true'
  [ -n "$INVITE" ] && SIGNUP="$SIGNUP,\"inviteCode\":\"$INVITE\""
  SIGNUP="$SIGNUP}"
  call POST /api/users/anonymous -c "$JAR" -H 'Content-Type: application/json' -d "$SIGNUP"
  USERID=$(field "['user']['id']")
  if [ "$STATUS" = "200" ] && [ -n "$USERID" ]; then
    CREATED=1
    ok "anonymous sign-up (18+ confirmed${INVITE:+, with the invite code})"
  else
    no "anonymous sign-up failed (answered $STATUS: $(field "['message']"))"
  fi
fi

if [ "$CREATED" = "1" ]; then
  H_JSON='Content-Type: application/json'
  call GET /api/csrf-token -b "$JAR"
  CSRF=$(field "['csrfToken']")
  if [ "$STATUS" = "200" ] && [ -n "$CSRF" ]; then ok "CSRF token issued"; else no "no CSRF token (answered $STATUS)"; fi
  H_CSRF="X-CSRF-Token: $CSRF"

  call POST /api/users/location -b "$JAR" -H "$H_JSON" -H "$H_CSRF" \
    -d '{"latitude":23.81,"longitude":90.41,"country":"Bangladesh","city":"Dhaka"}'
  if [ "$STATUS" = "200" ]; then ok "set location"; else no "set location answered $STATUS"; fi

  call GET /api/users/active -b "$JAR"
  if [ "$STATUS" = "200" ] && [ "$(field "['users'].__class__.__name__")" = "list" ]; then
    ok "people list answers with a list (the PostGIS query ran; who is nearby is checked by hand)"
  else
    no "people list answered $STATUS without a list — PostGIS?"
  fi

  call POST /api/users/me/ghost-mode -b "$JAR" -H "$H_JSON" -H "$H_CSRF" -d '{"enabled":true}'
  if [ "$STATUS" = "200" ]; then
    ok "ghost mode enabled (FREE_PRO_UNTIL active)"
    call POST /api/users/me/ghost-mode -b "$JAR" -H "$H_JSON" -H "$H_CSRF" -d '{"enabled":false}'
    [ "$STATUS" = "200" ] || no "ghost mode could not be switched off again (answered $STATUS)"
  elif [ "$STATUS" = "403" ]; then
    no "ghost mode 403 — FREE_PRO_UNTIL not set or in the past (Pro features are off)"
  else
    no "ghost mode answered $STATUS"
  fi

  # vsBot forces the DuelBot. Matchmaking ("allowBot") picks a real person
  # before the bot, and that person would get a challenge from an account that
  # is erased a moment later.
  call POST /api/duels -b "$JAR" -H "$H_JSON" -H "$H_CSRF" -d '{"vsBot":true}'
  if [ "$STATUS" = "200" ] && [ -n "$(field "['duel']['id']")" ] && [ "$(field "['duel']['isBotOpponent']")" = "True" ]; then
    ok "duel created against the bot"
  elif [ "$STATUS" = "200" ]; then
    no "the duel was made against a person, not the bot — someone real was challenged by the throwaway account"
  else
    no "duel was not created (answered $STATUS)"
  fi

  call POST /api/auth/magic-link -H "$H_JSON" -d '{"email":"smoke@example.com"}'
  if [ "$STATUS" = "200" ]; then ok "magic-link request → 200 (the email itself is checked by hand)"
  else no "magic-link request answered $STATUS"; fi

  erase
fi

# --- 10. Admin login page --------------------------------------------------
# Every address answers 200 with the app shell; only the admin panel's own
# address carries the admin-panel-path tag, so look for that.
if curl -s --max-time 20 "$BASE$ADMIN_PATH/login" 2>/dev/null | grep -q 'name="admin-panel-path"'; then
  ok "admin login page is served at the admin panel address"
else
  release_no "no admin panel at the address tried — pass the server's ADMIN_PANEL_PATH to this script"
fi

echo ""
echo "== $pass passed · $fail failed · $incomplete incomplete · $warn warnings =="
echo "By hand (not scriptable): a chat message end to end · the sign-in email arriving, with the right link · the admin second step · who shows up nearby."
if [ "$fail" != "0" ]; then exit 1; fi
if [ "$incomplete" != "0" ]; then exit 2; fi
exit 0
