import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFile } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

// scripts/prod-smoke.sh is the go-live check. Until 2026-12-26 it could pass
// without doing its job: any answer but 200 counted as "signup refused" (a
// server error included), a missing invite code skipped the whole signed-in
// run with exit 0, and "erased" meant only that curl had reached the server.
// Here it runs against a small stand-in server whose answers each test bends.

const SCRIPT = path.resolve(__dirname, "../../scripts/prod-smoke.sh");

interface Answers {
  rule: string;
  /** Status for a sign-up without a code. */
  noCodeStatus: number;
  noCodeBody: object;
  deleteStatus: number;
  /** Whether the session still works after the delete request. */
  accountSurvivesDelete: boolean;
  hsts: boolean;
  nonce: boolean;
  adminTag: boolean;
  duelStatus: number;
  /** A server that pairs the duel with a person whatever the request asks for. */
  duelPairsPerson: boolean;
  /**
   * The sign-up human check (Cloudflare Turnstile). "absent" is a server from
   * before the check existed; "broken" is one whose keys are wrong, which
   * refuses every sign-up.
   */
  humanCheck: "off" | "on" | "broken" | "absent";
  /** With the check on: whether the page the apps show is served. */
  humanCheckPage: boolean;
  /** With the check on: whether the page policy lets Cloudflare's script and frame load. */
  humanCheckPolicy: boolean;
  /** A server that says the check is on but lets a sign-up without a token through. */
  humanCheckEnforced: boolean;
}

const working = (): Answers => ({
  rule: "code",
  noCodeStatus: 403,
  noCodeBody: { message: "A valid invite code is required.", code: "JOIN_CODE_REQUIRED" },
  deleteStatus: 200,
  accountSurvivesDelete: false,
  hsts: true,
  nonce: true,
  adminTag: true,
  duelStatus: 200,
  duelPairsPerson: false,
  humanCheck: "off",
  humanCheckPage: true,
  humanCheckPolicy: true,
  humanCheckEnforced: true,
});

let answers: Answers;
let server: http.Server;
let base: string;
let seen: string[];
let deleted: boolean;
let duelRequests: Record<string, unknown>[];
/** How many real people got a challenge from the throwaway account. */
let peopleChallenged: number;
/** Every sign-up request's body, in order. */
let signUps: Record<string, unknown>[];
/** The one token the stand-in's human check accepts, once. */
const GOOD_TOKEN = "0.good-token_from.a-person";
let tokenUsed: boolean;

function body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let text = "";
    req.on("data", (chunk) => { text += chunk; });
    req.on("end", () => {
      try { resolve(JSON.parse(text || "{}")); } catch { resolve({}); }
    });
  });
}

beforeEach(async () => {
  answers = working();
  seen = [];
  deleted = false;
  duelRequests = [];
  peopleChallenged = 0;
  signUps = [];
  tokenUsed = false;
  server = http.createServer(async (req, res) => {
    // The script reads headers with HEAD requests; answer them like GET.
    const route = `${req.method === "HEAD" ? "GET" : req.method} ${req.url}`;
    seen.push(route);
    const signedIn = /sessionToken=smoke-session/.test(req.headers.cookie ?? "") && !(deleted && !answers.accountSurvivesDelete);
    const json = (status: number, payload: object, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(payload));
    };
    if (answers.hsts) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");

    if (route === "GET /api/health") return json(200, { status: "ok", db: "up" });
    if (route === "GET /") {
      const cloudflare = answers.humanCheck === "on" && answers.humanCheckPolicy;
      if (answers.nonce) {
        res.setHeader("Content-Security-Policy", cloudflare
          ? "default-src 'self';script-src 'self' 'nonce-abc123' https://challenges.cloudflare.com;frame-src https://challenges.cloudflare.com"
          : "default-src 'self';script-src 'self' 'nonce-abc123';frame-src 'none'");
      }
      res.writeHead(200, { "content-type": "text/html" });
      return res.end("<html></html>");
    }
    if (route === "GET /api/does-not-exist-xyz") return json(404, { message: "Not found" });
    if (route === "GET /api/join/policy") return json(200, { rule: answers.rule, venueName: null, radiusMeters: null });
    if (route === "GET /api/signup/check") {
      if (answers.humanCheck === "absent") return json(404, { message: "Not found" });
      if (answers.humanCheck === "broken") return json(503, { code: "HUMAN_CHECK_UNAVAILABLE", message: "We can't check new sign-ups right now." });
      return json(200, { siteKey: answers.humanCheck === "on" ? "0x4AAAAAAAstand-in-key_00" : null });
    }
    if (route === "GET /human-check") {
      if (answers.humanCheck !== "on" || !answers.humanCheckPage) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("Not found"); }
      res.writeHead(200, { "content-type": "text/html" });
      return res.end("<html><div id=check></div></html>");
    }
    if (route === "POST /api/users/anonymous") {
      const sent = await body(req);
      signUps.push(sent);
      // Like the real server: the human check answers before the joining rule.
      if (answers.humanCheck === "broken") return json(503, { code: "HUMAN_CHECK_UNAVAILABLE", message: "We can't check new sign-ups right now." });
      if (answers.humanCheck === "on" && answers.humanCheckEnforced) {
        if (!sent.turnstileToken) return json(403, { code: "HUMAN_CHECK_REQUIRED", message: "We need to check that you're a person." });
        if (sent.turnstileToken !== GOOD_TOKEN || tokenUsed) return json(403, { code: "HUMAN_CHECK_FAILED", message: "We couldn't confirm that you're a person." });
        tokenUsed = true;
      }
      if (answers.rule !== "open" && !sent.inviteCode) return json(answers.noCodeStatus, answers.noCodeBody);
      return json(200, { user: { id: "user-smoke-1" } }, { "set-cookie": "sessionToken=smoke-session; Path=/; HttpOnly" });
    }
    if (route === "GET /admin/login") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(answers.adminTag ? '<html><meta name="admin-panel-path" content="/admin"></html>' : "<html></html>");
    }
    if (route === "POST /api/auth/magic-link") return json(200, { message: "If that address has an account, a link is on its way." });
    if (!signedIn) return json(401, { message: "Not signed in" });
    if (route === "GET /api/csrf-token") return json(200, { csrfToken: "csrf-1" });
    if (route === "POST /api/users/location") return json(200, { ok: true });
    if (route === "GET /api/users/active") return json(200, { users: [], pagination: { page: 1, total: 0, hasNext: false } });
    if (route === "POST /api/users/me/ghost-mode") return json(200, { ghostMode: true });
    if (route === "POST /api/duels") {
      const sent = await body(req);
      duelRequests.push(sent);
      if (answers.duelStatus !== 200) return json(answers.duelStatus, { message: "no" });
      // Like the real server: only vsBot skips matchmaking, and matchmaking
      // picks a real person before the bot.
      const againstBot = sent.vsBot === true && !answers.duelPairsPerson;
      if (!againstBot) peopleChallenged += 1;
      return json(200, { duel: { id: "duel-1", isBotOpponent: againstBot }, opponentUsername: againstBot ? "DuelBot" : "someone_real" });
    }
    if (route === "GET /api/users/me") return json(200, { id: "user-smoke-1" });
    if (route === "DELETE /api/users/me") {
      if (answers.deleteStatus === 200) deleted = true;
      return json(answers.deleteStatus, answers.deleteStatus === 200 ? { ok: true } : { message: "Failed" });
    }
    return json(404, { message: "Not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function smoke(env: Record<string, string>): Promise<{ status: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      "bash",
      [SCRIPT],
      { env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "/tmp", BASE_URL: base, ...env }, timeout: 60_000 },
      (error, stdout, stderr) => {
        const status = error ? (typeof error.code === "number" ? error.code : 99) : 0;
        resolve({ status, output: `${stdout}\n${stderr}` });
      },
    );
  });
}

const RELEASE = { PROFILE: "release", EXPECT_RULE: "code", INVITE_CODE: "ABCD-1234" };

describe("scripts/prod-smoke.sh", () => {
  // Found 2026-12-26, before the first full run on production: the duel step
  // asked for matchmaking ("allowBot"), which picks a real person before the
  // bot. That person would get a challenge from an account erased seconds later.
  it("plays its duel against the bot, so no real person is challenged", async () => {
    const result = await smoke(RELEASE);

    expect(duelRequests).toEqual([{ vsBot: true }]);
    expect(peopleChallenged).toBe(0);
    expect(result.output).toMatch(/duel created against the bot/);
    expect(result.status).toBe(0);
  });

  it("fails when the duel was made against a person all the same", async () => {
    answers.duelPairsPerson = true;

    const result = await smoke(RELEASE);

    expect(result.output).toMatch(/against a person/);
    expect(result.status).toBe(1);
    expect(seen).toContain("DELETE /api/users/me");
  });

  it("passes when every check ran and passed, and leaves no account behind", async () => {
    const result = await smoke(RELEASE);

    expect(result.output).toContain("0 failed");
    expect(result.output).toContain("0 incomplete");
    expect(result.status).toBe(0);
    expect(seen).toContain("DELETE /api/users/me");
    expect(result.output).toMatch(/throwaway user erased/);
  });

  it("refuses to start without saying which joining rule is expected", async () => {
    const result = await smoke({ PROFILE: "release", INVITE_CODE: "ABCD-1234" });

    expect(result.status).toBe(2);
    expect(result.output).toContain("EXPECT_RULE");
    expect(seen).toEqual([]);
  });

  it("fails when the server's rule is not the expected one, and creates no account", async () => {
    answers.rule = "open";
    const result = await smoke(RELEASE);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/joining rule is "open", expected "code"/);
    expect(seen).not.toContain("POST /api/users/anonymous");
  });

  it("does not take a server error for a refusal", async () => {
    answers.noCodeStatus = 500;
    answers.noCodeBody = { message: "Internal Server Error" };
    const result = await smoke(RELEASE);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/sign-up without a code answered 500/);
  });

  it("does not take a rate limit for a refusal either", async () => {
    answers.noCodeStatus = 429;
    answers.noCodeBody = { message: "Too many accounts created from this address." };
    const result = await smoke(RELEASE);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/sign-up without a code answered 429/);
  });

  it("is incomplete, not passed, when the invite code needed for the signed-in checks is missing", async () => {
    const result = await smoke({ PROFILE: "release", EXPECT_RULE: "code" });

    expect(result.status).toBe(2);
    expect(result.output).toContain("INVITE_CODE");
    expect(result.output).toMatch(/1 incomplete/);
    expect(seen).not.toContain("GET /api/csrf-token");
  });

  it("fails when the account could not be deleted, and names the account to remove by hand", async () => {
    answers.deleteStatus = 500;
    const result = await smoke(RELEASE);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/could not erase the throwaway user/);
    expect(result.output).toContain("user-smoke-1");
    expect(result.output).not.toContain("smoke-session");
  });

  it("fails when the delete request answered 200 but the account still works", async () => {
    answers.accountSurvivesDelete = true;
    const result = await smoke(RELEASE);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/still signed in after deletion/);
  });

  it("fails a release run when the security headers are missing", async () => {
    answers.hsts = false;
    answers.nonce = false;
    const result = await smoke(RELEASE);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/HSTS header missing/);
    expect(result.output).toMatch(/CSP .*nonce/);
  });

  it("fails a release run when the admin page is not at the address given", async () => {
    answers.adminTag = false;
    const result = await smoke(RELEASE);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/no admin panel at the address tried/);
  });

  it("fails when a signed-in step fails, and still erases the account", async () => {
    answers.duelStatus = 500;
    const result = await smoke(RELEASE);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/duel/i);
    expect(seen).toContain("DELETE /api/users/me");
  });

  it("runs the signed-in checks without a code on an open server, and skips header checks in a local run", async () => {
    answers.rule = "open";
    answers.hsts = false;
    answers.nonce = false;
    answers.adminTag = false;
    const result = await smoke({ PROFILE: "local", EXPECT_RULE: "open" });

    expect(result.output).toContain("0 failed");
    expect(result.status).toBe(0);
    expect(seen).toContain("DELETE /api/users/me");
  });

  it("fails when the server cannot be reached at all", async () => {
    const result = await smoke({ ...RELEASE, BASE_URL: "http://127.0.0.1:9" });

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/health/);
  });

  // The sign-up human check (#82). The server asks for its token before it
  // looks at the invite code, so with the check on the old script failed on a
  // healthy server: its "no code" sign-up was refused for the wrong reason, and
  // its own sign-up carried no token. Found 2026-12-27; the real check goes on
  // on 31 December.
  describe("with the sign-up human check", () => {
    const sentToken = () => signUps.map((sent) => sent.turnstileToken ?? null);
    const sentCode = () => signUps.map((sent) => sent.inviteCode ?? null);

    it("says that the check is off and runs as before", async () => {
      const result = await smoke(RELEASE);

      expect(result.output).toMatch(/sign-up human check is off/);
      expect(result.status).toBe(0);
    });

    it("takes a server from before the check as having none", async () => {
      answers.humanCheck = "absent";
      const result = await smoke(RELEASE);

      expect(result.output).toMatch(/sign-up human check is off \(this server has none\)/);
      expect(result.status).toBe(0);
    });

    it("with the check on and no token: expects the check's own refusal, runs no signed-in check, and is incomplete", async () => {
      answers.humanCheck = "on";
      const result = await smoke(RELEASE);

      expect(result.output).toMatch(/sign-up human check is on/);
      expect(result.output).toMatch(/sign-up without a human-check token refused \(403 HUMAN_CHECK_REQUIRED\)/);
      expect(result.output).toMatch(/NOT RUN: .*HUMAN_CHECK_TOKEN/);
      expect(result.output).toContain("0 failed");
      expect(result.status).toBe(2);
      // One sign-up request only (the one that must be refused), and the invite
      // code was not spent on a sign-up that could not succeed.
      expect(sentCode()).toEqual([null]);
      expect(seen).not.toContain("GET /api/csrf-token");
    });

    it("with the check on and a token: signs up with it and runs every signed-in check", async () => {
      answers.humanCheck = "on";
      const result = await smoke({ ...RELEASE, HUMAN_CHECK_TOKEN: GOOD_TOKEN });

      expect(result.output).toContain("0 failed");
      expect(result.output).toContain("0 incomplete");
      expect(result.status).toBe(0);
      // The token works once: it must not be spent on the request that is meant to be refused.
      expect(sentToken()).toEqual([null, GOOD_TOKEN]);
      expect(sentCode()).toEqual([null, "ABCD-1234"]);
      expect(seen).toContain("DELETE /api/users/me");
    });

    it("fails, and says a token works once for five minutes, when the token is refused", async () => {
      answers.humanCheck = "on";
      const result = await smoke({ ...RELEASE, HUMAN_CHECK_TOKEN: "0.an-old-token" });

      expect(result.status).toBe(1);
      expect(result.output).toMatch(/works once, for five minutes/);
      expect(seen).not.toContain("GET /api/csrf-token");
    });

    it("does not send the token to a server whose check is off", async () => {
      const result = await smoke({ ...RELEASE, HUMAN_CHECK_TOKEN: GOOD_TOKEN });

      expect(result.status).toBe(0);
      expect(sentToken()).toEqual([null, null]);
    });

    it("fails when the check is expected on and is off", async () => {
      const result = await smoke({ ...RELEASE, EXPECT_HUMAN_CHECK: "on" });

      expect(result.output).toMatch(/sign-up human check is off, expected on/);
      expect(result.status).toBe(1);
    });

    it("fails when the check is expected off and is on", async () => {
      answers.humanCheck = "on";
      const result = await smoke({ ...RELEASE, EXPECT_HUMAN_CHECK: "off", HUMAN_CHECK_TOKEN: GOOD_TOKEN });

      expect(result.output).toMatch(/sign-up human check is on, expected off/);
      expect(result.status).toBe(1);
    });

    it("passes when the check is expected on, is on, and a token is given", async () => {
      answers.humanCheck = "on";
      const result = await smoke({ ...RELEASE, EXPECT_HUMAN_CHECK: "on", HUMAN_CHECK_TOKEN: GOOD_TOKEN });

      expect(result.status).toBe(0);
    });

    it("refuses to start with an EXPECT_HUMAN_CHECK that is neither on nor off", async () => {
      const result = await smoke({ ...RELEASE, EXPECT_HUMAN_CHECK: "yes" });

      expect(result.status).toBe(2);
      expect(result.output).toContain("EXPECT_HUMAN_CHECK");
      expect(seen).toEqual([]);
    });

    it("refuses to start with a token that holds characters a token never has", async () => {
      const result = await smoke({ ...RELEASE, HUMAN_CHECK_TOKEN: 'x","inviteCode":"other' });

      expect(result.status).toBe(2);
      expect(result.output).toContain("HUMAN_CHECK_TOKEN");
      expect(seen).toEqual([]);
    });

    it("fails, naming the cause, when the check is misconfigured and refuses every sign-up", async () => {
      answers.humanCheck = "broken";
      const result = await smoke(RELEASE);

      expect(result.output).toMatch(/MISCONFIGURED/);
      expect(result.output).toMatch(/refuses every sign-up/);
      expect(result.status).toBe(1);
      expect(seen).not.toContain("POST /api/users/anonymous");
    });

    it("on an open server with the check on, still makes sure a sign-up without a token is refused", async () => {
      answers.rule = "open";
      answers.humanCheck = "on";
      const result = await smoke({ PROFILE: "release", EXPECT_RULE: "open" });

      expect(result.output).toMatch(/sign-up without a human-check token refused \(403 HUMAN_CHECK_REQUIRED\)/);
      expect(result.status).toBe(2);
      expect(signUps).toHaveLength(1);
      // Nothing about invite codes on a server that does not use them.
      expect(result.output).toMatch(/By hand.*one sign-up on the website/s);
      expect(result.output).not.toMatch(/wrong invite code/);
    });

    it("fails when the check is on but a sign-up without a token gets through, and erases that account", async () => {
      answers.rule = "open";
      answers.humanCheck = "on";
      answers.humanCheckEnforced = false;
      const result = await smoke({ PROFILE: "release", EXPECT_RULE: "open" });

      expect(result.output).toMatch(/sign-up without a human-check token SUCCEEDED/);
      expect(result.status).toBe(1);
      expect(seen).toContain("DELETE /api/users/me");
    });

    it("fails when the check is on but the joining rule answered first", async () => {
      answers.humanCheck = "on";
      answers.humanCheckEnforced = false;
      const result = await smoke(RELEASE);

      expect(result.output).toMatch(/expected 403 HUMAN_CHECK_REQUIRED/);
      expect(result.status).toBe(1);
    });

    it("fails when the check is on and the page the apps show is not served", async () => {
      answers.humanCheck = "on";
      answers.humanCheckPage = false;
      const result = await smoke({ ...RELEASE, HUMAN_CHECK_TOKEN: GOOD_TOKEN });

      expect(result.output).toMatch(/check page answered 404/);
      expect(result.status).toBe(1);
    });

    it("fails a release run when the check is on and the page policy keeps Cloudflare out", async () => {
      answers.humanCheck = "on";
      answers.humanCheckPolicy = false;
      const result = await smoke({ ...RELEASE, HUMAN_CHECK_TOKEN: GOOD_TOKEN });

      expect(result.output).toMatch(/challenges\.cloudflare\.com/);
      expect(result.status).toBe(1);
    });

    it("names what is left to do by hand when the check is on", async () => {
      answers.humanCheck = "on";
      const result = await smoke({ ...RELEASE, HUMAN_CHECK_TOKEN: GOOD_TOKEN });

      expect(result.output).toMatch(/By hand.*wrong invite code/s);
    });
  });
});
