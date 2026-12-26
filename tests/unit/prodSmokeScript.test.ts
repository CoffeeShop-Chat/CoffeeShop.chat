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
});

let answers: Answers;
let server: http.Server;
let base: string;
let seen: string[];
let deleted: boolean;
let duelRequests: Record<string, unknown>[];
/** How many real people got a challenge from the throwaway account. */
let peopleChallenged: number;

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
      if (answers.nonce) res.setHeader("Content-Security-Policy", "default-src 'self';script-src 'self' 'nonce-abc123'");
      res.writeHead(200, { "content-type": "text/html" });
      return res.end("<html></html>");
    }
    if (route === "GET /api/does-not-exist-xyz") return json(404, { message: "Not found" });
    if (route === "GET /api/join/policy") return json(200, { rule: answers.rule, venueName: null, radiusMeters: null });
    if (route === "POST /api/users/anonymous") {
      const sent = await body(req);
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
});
