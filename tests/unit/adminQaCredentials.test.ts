import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

// Test the actual CLI output in isolated processes without a server or browser.
const fixtures = {
  PATH: process.env.PATH, SEED_TOKEN: "seed", USER_JSON: "{}",
  ADMIN_EMAIL: "qa@example.test", ADMIN_PASS: "password-marker",
  ADMIN_TOTP_SECRET: "JBSWY3DPEHPK3PXP",
};

function run(command: string, args: string[], scenario: string) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: { ...fixtures, SCENARIO: scenario, ADMIN_TOTP_SECRET: scenario === "missing" ? "" : fixtures.ADMIN_TOTP_SECRET },
  });
  const output = result.stdout + result.stderr;
  expect(result.error).toBeUndefined();
  expect(result.status, output).toBe(0);
  expect(output).not.toMatch(/JBSWY3DPEHPK3PXP|password-marker|recovery-marker|cookie-marker|\b\d{6}\b/);
}

it.each(["missing", "setup", "denied", "code"])("smoke sign-in keeps credentials private (%s)", scenario => {
  run(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { adminSignIn } from "./scripts/smoke-test.mjs";
    const {SCENARIO: mode, ADMIN_EMAIL: email, ADMIN_PASS: password} = process.env;
    let calls = 0;
    global.fetch = async (url, options) => {
      const login = ++calls === 1;
      assert.equal(new URL(url).pathname, "/api/admin/auth/" + (login ? "login" : "two-step/verify"));
      if (!login) assert.match(JSON.parse(options.body).code, /^[0-9]{6}$/);
      return new Response(JSON.stringify({
        step: mode === "setup" ? "setup" : "code", secret: process.env.ADMIN_TOTP_SECRET,
        backupCodes: ["recovery-marker"],
      }), {
        status: !login && mode === "denied" ? 401 : 200,
        headers: { "Set-Cookie": "adminSessionToken=cookie-marker-" + calls + "; HttpOnly" },
      });
    };
    const result = await adminSignIn({ email, password }, "ADMIN_TOTP_SECRET");
    assert.equal(calls, mode === "missing" ? 0 : mode === "setup" ? 1 : 2);
    assert.equal(result.cookie, mode === "code" ? "adminSessionToken=cookie-marker-2" : undefined);
  `], scenario);
});

it.each(["missing", "setup", "error", "code"])("walkthrough never captures admin screens (%s)", scenario => {
  run("python3", ["-c", `
import os, runpy, sys
from unittest.mock import MagicMock, patch
mode = os.environ["SCENARIO"]
api = sys.modules["playwright.sync_api"] = MagicMock()
browser = api.sync_playwright.return_value.__enter__.return_value.chromium.launch.return_value
user, admin = MagicMock(), MagicMock()
browser.new_context.side_effect = [user, admin]
user.new_page.return_value.inner_text.return_value = "home"
page = admin.new_page.return_value
page.inner_text.return_value = "recovery-marker"
page.locator.return_value.count.return_value = int(mode == "setup")
if mode == "error":
    page.fill.side_effect = RuntimeError("password-marker")
with patch("os.makedirs"):
    try:
        runpy.run_path("scripts/browser-walkthrough.py")
    except SystemExit as exit:
        assert exit.code == (0 if mode == "code" else 1)
    else:
        raise AssertionError("Expected walkthrough exit status")
page.screenshot.assert_not_called()
assert page.keyboard.type.call_count == int(mode == "code")
  `], scenario);
});
