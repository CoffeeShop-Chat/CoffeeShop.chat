import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createUserLimiter } from "../../server/security";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  for (const key of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) {
    await (createUserLimiter as any).resetKey(key);
  }
});
afterEach(() => { vi.restoreAllMocks(); });

const signup = (username: string, extra: object = {}) =>
  request(app)
    .post("/api/users/anonymous")
    .send({ username, interests: ["Technology", "Science"], ageAttested: true, ...extra });

describe("POST /api/users/anonymous — username already taken", () => {
  it("answers 409 'Username already taken', not 500", async () => {
    expect((await signup("TakenName")).status).toBe(200);
    const second = await signup("TakenName");
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ message: "Username already taken", code: "DUPLICATE_USERNAME" });
  });

  it("does not write the failed query's parameters (username, coordinates) to the log", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await signup("TakenName");
    await signup("TakenName", { latitude: 23.8133, longitude: 90.4125, city: "Dhaka", country: "Bangladesh" });
    const logged = errors.mock.calls.map((call) => call.map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : JSON.stringify(part))).join(" ")).join("\n");
    expect(logged).not.toMatch(/23\.8133|90\.4125|TakenName|insert into/i);
  });
});
