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
#   EXPECT_HUMAN_CHECK  optional: on | off. The run fails when the server's
#                     sign-up human check (Cloudflare Turnstile) is in the other
#                     state. Left out, the run reports the state and adapts.
#   HUMAN_CHECK_TOKEN a token from the human check, needed for the signed-in
#                     checks while the check is on (the script cannot pass the
#                     check itself; without a token those checks are NOT RUN).
#                     A token works once, for five minutes. To get one: open
#                     <BASE_URL>/human-check in a browser, wait for the check to
#                     pass, then run this in the browser's developer console:
#                       document.querySelector('[name="cf-turnstile-response"]').value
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
EXPECT_HC="${EXPECT_HUMAN_CHECK:-}"
HC_TOKEN="${HUMAN_CHECK_TOKEN:-}"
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
case "$EXPECT_HC" in
  ""|on|off) ;;
  *) echo "EXPECT_HUMAN_CHECK must be on or off (got: $EXPECT_HC). Nothing was checked." >&2; exit 2 ;;
esac
# The token goes into a JSON body as it is: accept only what a token is made of.
case "$HC_TOKEN" in
  *[!A-Za-z0-9._-]*)
    echo "HUMAN_CHECK_TOKEN holds characters a token never has (letters, digits, . _ - only)." >&2
    echo "Copy it again without quotes or spaces. Nothing was checked." >&2
    exit 2
    ;;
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

# --- 4b. Sign-up human check (Cloudflare Turnstile) -------------------------
# on | off | broken (its keys are wrong: the server refuses every sign-up) |
# unknown. A server from before the check existed answers 404: that is "off".
call GET /api/signup/check
HC=unknown; HC_NOTE=""
if [ "$STATUS" = "200" ]; then
  HC=$(python3 -c "import sys,json
try:
    v = json.load(open(sys.argv[1]))
    key = v['siteKey']
    print('on' if isinstance(key, str) and key else 'off' if key is None else 'unknown')
except Exception:
    print('unknown')" "$BODY" 2>/dev/null)
  [ -n "$HC" ] || HC=unknown
elif [ "$STATUS" = "404" ]; then
  HC=off; HC_NOTE=" (this server has none)"
elif [ "$STATUS" = "503" ] && [ "$(field "['code']")" = "HUMAN_CHECK_UNAVAILABLE" ]; then
  HC=broken
fi
case "$HC" in
  on|off)
    if [ -z "$EXPECT_HC" ] || [ "$EXPECT_HC" = "$HC" ]; then ok "sign-up human check is $HC$HC_NOTE"
    else no "sign-up human check is $HC, expected $EXPECT_HC"; fi
    ;;
  broken)
    no "sign-up human check is MISCONFIGURED — the server refuses every sign-up (its startup log line \"Sign-up human check: …\" says why)"
    ;;
  *)
    no "could not read the sign-up human check (answered $STATUS)"
    ;;
esac
if [ "$HC" = "on" ]; then
  PAGE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$BASE/human-check" 2>/dev/null) || PAGE=000
  if [ "$PAGE" = "200" ]; then ok "the page the apps show for the check is served"
  else no "the apps' check page answered $PAGE — nobody can sign up in the apps"; fi
  POLICY=$(curl -sI --max-time 20 "$BASE/" 2>/dev/null | grep -i "^content-security-policy:")
  if printf '%s' "$POLICY" | grep -qE "script-src[^;]*challenges\.cloudflare\.com" \
     && printf '%s' "$POLICY" | grep -qE "frame-src[^;]*challenges\.cloudflare\.com"; then
    ok "page policy lets the check load (script-src and frame-src name challenges.cloudflare.com)"
  else
    release_no "page policy (CSP) does not name challenges.cloudflare.com for scripts and frames — the check cannot load on the website"
  fi
fi

# A sign-up that brings no proof must be refused, with the answer of the first
# gate it meets: the human check when that is on (the server asks for its token
# before it looks at an invite code), otherwise the joining rule.
RANDOM_PART=$(printf '%06d' $(( (RANDOM * 32768 + RANDOM) % 1000000 )))
WANT=""; LACKS="a code"
if [ "$RULE_OK" = "1" ] && [ "$HC" = "on" ]; then
  WANT="HUMAN_CHECK_REQUIRED"; LACKS="a human-check token"
elif [ "$RULE_OK" = "1" ] && [ "$HC" != "broken" ]; then
  case "$EXPECT" in
    code) WANT="JOIN_CODE_REQUIRED" ;;
    nearby) WANT="JOIN_NOT_NEARBY" ;;
    nearby_or_code) WANT="JOIN_NEARBY_OR_CODE_REQUIRED" ;;
  esac
fi
if [ -n "$WANT" ]; then
  call POST /api/users/anonymous -c "$PROBE_JAR" -H 'Content-Type: application/json' \
    -d '{"username":"probe_'"$RANDOM_PART"'","interests":["Technology"],"ageAttested":true}'
  GOT=$(field "['code']")
  if [ "$STATUS" = "403" ] && [ "$GOT" = "$WANT" ]; then
    if [ "$HC" = "on" ]; then ok "sign-up without a human-check token refused (403 $WANT)"
    else ok "sign-up without proof refused (403 $WANT)"; fi
  elif [ "$STATUS" = "200" ]; then
    if [ "$HC" = "on" ]; then no "sign-up without a human-check token SUCCEEDED — the check is not enforced"
    else no "sign-up without a code SUCCEEDED — the rule is not enforced"; fi
    # That account is real: erase it.
    PROBE_ID=$(field "['user']['id']")
    PROBE_CSRF=$(curl -s --max-time 20 -b "$PROBE_JAR" "$BASE/api/csrf-token" | python3 -c "import sys,json
try: print(json.load(sys.stdin)['csrfToken'])
except Exception: pass" 2>/dev/null)
    PROBE_DEL=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -b "$PROBE_JAR" -X DELETE "$BASE/api/users/me" -H "X-CSRF-Token: $PROBE_CSRF" 2>/dev/null)
    [ "$PROBE_DEL" = "200" ] || no "could not erase the account that sign-up made — remove account $PROBE_ID by hand"
  else
    no "sign-up without $LACKS answered $STATUS${GOT:+ ($GOT)}, expected 403 $WANT — that is not a refusal"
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

# While the human check is on, a sign-up needs a token only a person can get.
# Say so before the invite code is spent on a sign-up that cannot succeed.
if [ "$RULE_OK" = "1" ] && [ "$EXPECT" != "nearby" ]; then
  if [ "$HC" = "broken" ]; then
    [ "$RUN_SIGNED_IN" = "1" ] && missing "the signed-in checks cannot run while the server refuses every sign-up"
    RUN_SIGNED_IN=0
  elif [ "$HC" = "on" ] && [ -z "$HC_TOKEN" ]; then
    missing "the signed-in checks need a person while the sign-up human check is on — pass HUMAN_CHECK_TOKEN (how to get one is at the top of this script), or do them by hand"
    RUN_SIGNED_IN=0
  fi
fi

if [ "$RUN_SIGNED_IN" = "1" ]; then
  SIGNUP='{"username":"smoke_'"$RANDOM_PART"'","interests":["Technology","Travel"],"ageAttested":true'
  [ -n "$INVITE" ] && SIGNUP="$SIGNUP,\"inviteCode\":\"$INVITE\""
  [ "$HC" = "on" ] && SIGNUP="$SIGNUP,\"turnstileToken\":\"$HC_TOKEN\""
  SIGNUP="$SIGNUP}"
  call POST /api/users/anonymous -c "$JAR" -H 'Content-Type: application/json' -d "$SIGNUP"
  USERID=$(field "['user']['id']")
  if [ "$STATUS" = "200" ] && [ -n "$USERID" ]; then
    CREATED=1
    ok "anonymous sign-up (18+ confirmed${INVITE:+, with the invite code}$([ "$HC" = "on" ] && echo ", with a human-check token"))"
  elif [ "$(field "['code']")" = "HUMAN_CHECK_FAILED" ]; then
    no "anonymous sign-up failed: the server did not accept HUMAN_CHECK_TOKEN — a token works once, for five minutes; get a new one and run again"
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
BY_HAND="a chat message end to end · the sign-in email arriving, with the right link · the admin second step · who shows up nearby"
if [ "$HC" = "on" ]; then
  BY_HAND="$BY_HAND · one sign-up on the website and one in each app"
  # The joining rule sits behind the human check, where this script cannot reach.
  case "$EXPECT" in
    code|nearby_or_code) BY_HAND="$BY_HAND · a sign-up with a wrong invite code is refused" ;;
  esac
fi
echo "By hand (not scriptable): $BY_HAND."
if [ "$fail" != "0" ]; then exit 1; fi
if [ "$incomplete" != "0" ]; then exit 2; fi
exit 0
