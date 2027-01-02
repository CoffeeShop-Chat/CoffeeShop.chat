import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { userCredentials } from "@shared/schema";
import { apiRequest, setCsrfTokenGetter, setCsrfTokenRefresher, setSessionExpiredHandler } from "../../client/src/lib/queryClient";
import { completePasswordReset } from "../../client/src/lib/passwordReset";

// The website's own request code against the real routes. The page used to send
// `password` where the server reads `newPassword`, and to wait for a security
// token a signed-out visitor cannot have, so no password could be reset.
let app: Express;
const EMAIL = "reset_client@example.com";
const TOKEN = "resettoken_" + "b".repeat(40);
const PASSWORD = "Str0ng!Passw0rd9";

beforeAll(async () => {
  ({ app } = await createApp());
});

beforeEach(async () => {
  await resetDb();
  setCsrfTokenGetter(() => null);
  setCsrfTokenRefresher(async () => null);
  vi.stubGlobal("fetch", async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const res = await request(app).post(url).set(init.headers).send(init.body);
    return {
      ok: res.status < 400,
      status: res.status,
      url: `http://localhost${url}`,
      statusText: "",
      headers: { get: (name: string) => res.headers[name.toLowerCase()] ?? null },
      text: async () => res.text,
      json: async () => res.body,
    };
  });
  const created = await request(app)
    .post("/api/users/anonymous")
    .send({ username: "reset_client", interests: ["coffee"], ageAttested: true });
  await db.insert(userCredentials).values({
    userId: created.body.user.id,
    email: EMAIL,
    emailVerified: true,
    passwordResetToken: TOKEN,
    passwordResetTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("resetting a password from the website, signed out", () => {
  it("saves the new password, which then signs in", async () => {
    await completePasswordReset(TOKEN, PASSWORD);
    const login = await apiRequest("POST", "/api/auth/login", { email: EMAIL, password: PASSWORD });
    expect((await login.json()).user.username).toBe("reset_client");
  });

  it("shows why a correct password was refused, and signs nobody out", async () => {
    await completePasswordReset(TOKEN, PASSWORD);
    await db.update(userCredentials).set({ emailVerified: false });
    const expired = vi.fn();
    setSessionExpiredHandler(expired);
    await expect(apiRequest("POST", "/api/auth/login", { email: EMAIL, password: PASSWORD }))
      .rejects.toThrow(/Email not verified/);
    expect(expired).not.toHaveBeenCalled();
  });
});
