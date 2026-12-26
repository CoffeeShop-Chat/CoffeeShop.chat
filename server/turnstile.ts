// "Are you a person?" at sign-up, through Cloudflare Turnstile.
//
// Off until BOTH keys are set. Once anything is set the check is required, and
// every doubt refuses the sign-up: half-set keys, Cloudflare's public test keys
// in production, or Cloudflare not answering. An open door because of a typo
// would be worse than a closed one, and the startup log says which case applies.
//
// Browsers and apps ask GET /api/signup/check for the public site key. The apps
// cannot run Turnstile natively, so they show GET /human-check in a web view.
import { randomUUID } from "crypto";
import type { Express, Response } from "express";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
/** Names what the token is for, so one made for another page is refused. */
export const TURNSTILE_ACTION = "signup";
const MAX_TOKEN_LENGTH = 2048;
const TIMEOUT_MS = 4000;

type Env = Record<string, string | undefined>;

export type TurnstileConfig =
  | { status: "off" }
  | { status: "invalid"; reason: string }
  | { status: "on"; siteKey: string; secret: string; testKeys: boolean; hosts: string[] };

/** Cloudflare's published dummy keys: 1x000…, 2x000…, 3x000… */
const isTestKey = (key: string) => /^[123]x0{10,}/.test(key);

export function resolveTurnstile(env: Env = process.env): TurnstileConfig {
  const siteKey = (env.TURNSTILE_SITE_KEY ?? "").trim();
  const secret = (env.TURNSTILE_SECRET_KEY ?? "").trim();
  if (!siteKey && !secret) return { status: "off" };
  if (!siteKey) return { status: "invalid", reason: "TURNSTILE_SITE_KEY is missing" };
  if (!secret) return { status: "invalid", reason: "TURNSTILE_SECRET_KEY is missing" };
  // The site key is written into a page and a JSON reply: plain characters only.
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(siteKey)) return { status: "invalid", reason: "TURNSTILE_SITE_KEY is not a site key" };
  const testKeys = isTestKey(siteKey) || isTestKey(secret);
  if (testKeys && env.NODE_ENV === "production") {
    return { status: "invalid", reason: "Cloudflare's public test keys are set" };
  }
  const origins = (env.ALLOWED_ORIGINS ?? "").split(",").flatMap((origin) => {
    try { return [new URL(origin.trim()).hostname]; } catch { return []; }
  });
  const hosts = Array.from(new Set([...origins, (env.CANONICAL_HOST || "coffeeshop.chat").toLowerCase()]));
  return { status: "on", siteKey, secret, testKeys, hosts };
}

/** One line for the startup log. Never prints a key. */
export function turnstileStartupLine(config: TurnstileConfig = resolveTurnstile()): string {
  switch (config.status) {
    case "off":
      return "Sign-up human check: off (no Turnstile keys)";
    case "invalid":
      return `Sign-up human check: MISCONFIGURED — ${config.reason}; every sign-up is refused`;
    case "on":
      return `Sign-up human check: on${config.testKeys ? " (Cloudflare TEST keys)" : ""}`;
  }
}

export type HumanCheckResult = "ok" | "required" | "failed" | "unavailable";

interface VerifyReply {
  success?: unknown;
  hostname?: unknown;
  action?: unknown;
  "error-codes"?: unknown;
}

/**
 * Ask Cloudflare whether this token is good. A token works once, for five
 * minutes. The visitor's IP address is deliberately not sent from here.
 */
export async function verifyHumanCheck(
  token: unknown,
  config: TurnstileConfig = resolveTurnstile(),
  fetchImpl: typeof fetch = fetch,
): Promise<HumanCheckResult> {
  if (config.status === "off") return "ok";
  if (config.status === "invalid") return "unavailable";
  if (typeof token !== "string" || !token) return "required";
  if (token.length > MAX_TOKEN_LENGTH) return "failed";

  // The same key on both tries, so a retry of a lost reply is not "already used".
  const body = JSON.stringify({ secret: config.secret, response: token, idempotency_key: randomUUID() });
  for (let attempt = 0; attempt < 2; attempt++) {
    let reply: VerifyReply | null = null;
    try {
      const res = await fetchImpl(VERIFY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      reply = (await res.json()) as VerifyReply | null;
    } catch {
      continue;
    }
    if (reply?.success === true) {
      if (config.testKeys) return "ok"; // test replies carry no action and a dummy host
      const host = typeof reply.hostname === "string" ? reply.hostname.toLowerCase() : "";
      if (reply.action === TURNSTILE_ACTION && config.hosts.includes(host)) return "ok";
      console.warn("Sign-up human check: a valid token for another page or site was refused");
      return "failed";
    }
    const codes = Array.isArray(reply?.["error-codes"]) ? reply["error-codes"].map(String) : [];
    if (codes.some((code) => code.endsWith("input-secret"))) {
      console.error("Sign-up human check: Cloudflare does not accept TURNSTILE_SECRET_KEY");
      return "unavailable";
    }
    if (codes.length > 0 && !codes.includes("internal-error")) return "failed";
  }
  console.error("Sign-up human check: no usable answer from Cloudflare");
  return "unavailable";
}

/** Answer a sign-up that did not pass. Older apps show `message` as it is. */
export function refuseHumanCheck(res: Response, result: Exclude<HumanCheckResult, "ok">): Response {
  res.set("Cache-Control", "no-store");
  if (result === "unavailable") {
    return res.status(503).json({
      code: "HUMAN_CHECK_UNAVAILABLE",
      message: "We can't check new sign-ups right now. Please try again in a few minutes.",
    });
  }
  return res.status(403).json(
    result === "required"
      ? {
          code: "HUMAN_CHECK_REQUIRED",
          message: "We need to check that you're a person. Update the app, or reload the page, and try again.",
        }
      : { code: "HUMAN_CHECK_FAILED", message: "We couldn't confirm that you're a person. Please try again." },
  );
}

/** The page the apps show in a web view. It hands the token to the app and nothing else. */
export function humanCheckPage(siteKey: string, nonce: string, theme: "light" | "dark"): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Sign-up check</title>
<style>html,body{margin:0;background:transparent}#check{display:flex;justify-content:center}</style>
</head>
<body>
<div id="check"></div>
<script nonce="${nonce}">
function tell(message) {
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message));
}
function fail() { tell({ type: "error" }); return true; }
function start() {
  turnstile.render("#check", {
    sitekey: "${siteKey}",
    action: "${TURNSTILE_ACTION}",
    theme: "${theme}",
    retry: "never",
    callback: function (token) { tell({ type: "token", token: token }); },
    "error-callback": fail,
    "timeout-callback": fail,
    "unsupported-callback": fail
  });
}
var script = document.createElement("script");
script.src = "${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit&onload=start";
script.onerror = fail;
document.head.appendChild(script);
</script>
</body>
</html>`;
}

export function registerTurnstileRoutes(app: Express): void {
  // Public. `siteKey: null` means no check here; the site key itself is public.
  app.get("/api/signup/check", (_req, res) => {
    const config = resolveTurnstile();
    res.set("Cache-Control", "no-store");
    if (config.status === "invalid") return refuseHumanCheck(res, "unavailable");
    res.json({ siteKey: config.status === "on" ? config.siteKey : null });
  });

  app.get("/human-check", (req, res) => {
    const config = resolveTurnstile();
    res.set("Cache-Control", "no-store");
    if (config.status !== "on") return res.status(404).type("text/plain").send("Not found");
    res.type("html").send(humanCheckPage(config.siteKey, res.locals.nonce, req.query.theme === "dark" ? "dark" : "light"));
  });
}
