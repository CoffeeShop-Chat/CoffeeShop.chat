/** Cloudflare Turnstile at sign-up: off without keys, closed on every doubt once a key is set. */
import { describe, expect, it, vi } from "vitest";
import { humanCheckPage, resolveTurnstile, turnstileStartupLine, verifyHumanCheck } from "../../server/turnstile";

const SITE = "0x4AAAAAAAexampleSite";
const SECRET = "0x4AAAAAAAexampleSecretValue";
const prod = {
  NODE_ENV: "production", TURNSTILE_SITE_KEY: SITE, TURNSTILE_SECRET_KEY: SECRET,
  ALLOWED_ORIGINS: "https://coffeeshop.chat,https://www.coffeeshop.chat", CANONICAL_HOST: "coffeeshop.chat",
};
const on = resolveTurnstile(prod);
const good = { success: true, hostname: "coffeeshop.chat", action: "signup" };
const answering = (...replies: unknown[]) => {
  const queue = [...replies];
  return vi.fn(async () => {
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next));
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
};

describe("resolveTurnstile", () => {
  it("is off only when neither key is set", () => {
    expect(resolveTurnstile({}).status).toBe("off");
    expect(resolveTurnstile({ TURNSTILE_SITE_KEY: SITE }).status).toBe("invalid");
    expect(resolveTurnstile({ TURNSTILE_SECRET_KEY: SECRET }).status).toBe("invalid");
    expect(on.status).toBe("on");
  });
  it("refuses a site key that could break out of the page", () => {
    expect(resolveTurnstile({ ...prod, TURNSTILE_SITE_KEY: '"</script><script>' }).status).toBe("invalid");
  });
  it("refuses Cloudflare's always-pass test keys in production only", () => {
    const test = { TURNSTILE_SITE_KEY: "1x00000000000000000000AA", TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA" };
    expect(resolveTurnstile({ ...test, NODE_ENV: "production" }).status).toBe("invalid");
    expect(resolveTurnstile(test)).toMatchObject({ status: "on", testKeys: true });
  });
  it("never prints a key at startup", () => {
    for (const config of [on, resolveTurnstile({ TURNSTILE_SECRET_KEY: SECRET })]) {
      expect(turnstileStartupLine(config)).not.toContain(SECRET);
      expect(turnstileStartupLine(config)).not.toContain(SITE);
    }
    expect(turnstileStartupLine(resolveTurnstile({ TURNSTILE_SECRET_KEY: SECRET }))).toMatch(/MISCONFIGURED/);
  });
});

describe("verifyHumanCheck", () => {
  it("asks nothing when off and passes nobody when misconfigured", async () => {
    const f = answering(good);
    expect(await verifyHumanCheck(undefined, { status: "off" }, f)).toBe("ok");
    expect(await verifyHumanCheck("t", { status: "invalid", reason: "x" }, f)).toBe("unavailable");
    expect(f).not.toHaveBeenCalled();
  });
  it("refuses a missing or oversized token without asking Cloudflare", async () => {
    const f = answering(good);
    for (const token of [undefined, "", 5, {}]) expect(await verifyHumanCheck(token, on, f)).toBe("required");
    expect(await verifyHumanCheck("x".repeat(2049), on, f)).toBe("failed");
    expect(f).not.toHaveBeenCalled();
  });
  it("accepts a good token and sends no address", async () => {
    const f = answering(good);
    expect(await verifyHumanCheck("t", on, f)).toBe("ok");
    const sent = JSON.parse((f.mock.calls[0] as any)[1].body);
    expect(Object.keys(sent).sort()).toEqual(["idempotency_key", "response", "secret"]);
  });
  it("refuses a good token made for another site or another page", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await verifyHumanCheck("t", on, answering({ ...good, hostname: "evil.test" }))).toBe("failed");
    expect(await verifyHumanCheck("t", on, answering({ ...good, action: "login" }))).toBe("failed");
    expect(await verifyHumanCheck("t", on, answering({ success: true }))).toBe("failed");
  });
  it("refuses a used or invalid token at once", async () => {
    const f = answering({ success: false, "error-codes": ["timeout-or-duplicate"] });
    expect(await verifyHumanCheck("t", on, f)).toBe("failed");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("tries once more with the same request id, then refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const recovered = answering(new Error("timeout"), good);
    expect(await verifyHumanCheck("t", on, recovered)).toBe("ok");
    const ids = recovered.mock.calls.map((c: any) => JSON.parse(c[1].body).idempotency_key);
    expect(ids[0]).toBe(ids[1]);
    for (const down of [answering(new Error("down")), answering({ success: false, "error-codes": ["internal-error"] }), answering(null)]) {
      expect(await verifyHumanCheck("t", on, down)).toBe("unavailable");
      expect(down).toHaveBeenCalledTimes(2);
    }
  });
  it("calls a wrong secret our problem, not the visitor's", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await verifyHumanCheck("t", on, answering({ success: false, "error-codes": ["invalid-input-secret"] }))).toBe("unavailable");
  });
});

it("the apps' page carries the nonce and site key, and never the secret", () => {
  const page = humanCheckPage(SITE, "NONCE", "dark");
  expect(page).toContain('<script nonce="NONCE">');
  expect(page).toContain(SITE);
  expect(page).not.toContain(SECRET);
});
