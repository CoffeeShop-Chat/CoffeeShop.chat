#!/usr/bin/env bash
# Offline Caddy routing test. Uses a temporary pause file and a stand-in
# upstream, never touches deploy/traffic or the production Caddy instance.
set -euo pipefail
cd "$(dirname "$0")/../.."
CADDY="${CADDY:-caddy}"
tmp="$(mktemp -d)"
pid=""
function stop_test_proxy() {
  if [[ -n "$pid" ]]; then
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf -- "$tmp"
}
trap stop_test_proxy EXIT
export XDG_DATA_HOME="$tmp/data" XDG_CONFIG_HOME="$tmp/config"
python3 - "$tmp" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1]).resolve()
config = Path("deploy/Caddyfile").read_text()
for old, new in [
    # Left in, this block would ask for a real certificate.
    ("\nwww.coffeeshop.chat {\n\tredir https://coffeeshop.chat{uri} permanent\n}\n", ""),
    ("email admin@coffeeshop.chat", "admin off"),
    ("coffeeshop.chat {", "http://127.0.0.1:55878 {\n    bind 127.0.0.1"),
    ("root /srv/traffic", f'root "{root}"'),
    ("root /srv/pages", f'root "{Path("client/public").resolve()}"'),
    ("reverse_proxy app:5000", 'respond "forwarded" 200'),
]:
    if old not in config:
        raise ValueError(f"Update the test fixture for {old}")
    config = config.replace(old, new)
(root / "Caddyfile").write_text(config)
PY
"$CADDY" run --config "$tmp/Caddyfile" --adapter caddyfile > "$tmp/output" 2>&1 &
pid=$!
sleep 1
if ! kill -0 "$pid" 2>/dev/null; then
  cat "$tmp/output" >&2
  exit 1
fi
python3 - "$tmp" <<'PY'
from pathlib import Path
from http.client import HTTPConnection
import json
import sys

marker = Path(sys.argv[1]) / "pause"

def verify(method, path, status, cookie=""):
    c = HTTPConnection("127.0.0.1", 55878, timeout=3)
    c.request(method, path, headers={"Cookie": cookie})
    r = c.getresponse()
    body = r.read()
    c.close()
    print(method, path, r.status)
    assert r.status == status
    if status == 503:
        assert r.getheader("Retry-After") == "60"
        assert r.getheader("Cache-Control") == "no-store"
        if method == "POST":
            assert json.loads(body)["code"] == "SIGNUP_BUSY"
        elif method == "GET":
            assert b"All tables are full" in body
    elif method != "HEAD":
        assert body == b"forwarded"

verify("GET", "/", 200)
marker.touch()
verify("GET", "/", 503)
verify("HEAD", "/index.html", 503)
verify("GET", "/?utm_source=reddit", 503)
verify("GET", "/?returning=1", 200)
verify("GET", "/", 200, "a=1; sessionToken=demo")
verify("POST", "/api/users/anonymous", 503, "sessionToken=demo")
verify("POST", "/api/users/anonymous/", 503)
for path in ["/api/health", "/admin/login", "/ws", "/privacy"]:
    verify("GET", path, 200)
verify("POST", "/api/messages", 200)
marker.unlink()
verify("GET", "/", 200)
verify("POST", "/api/users/anonymous", 200)
PY
