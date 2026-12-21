/**
 * At most 10 real location changes an hour per account, across both routes
 * that set coordinates. Stops one account sweeping discovery around the world.
 * Repeats of the same place (and GPS jitter under ~1 km) are not counted.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function setLocation(u: TestUser, latitude: number, longitude: number) {
  return request(app).post("/api/users/location")
    .set("Cookie", cookie(u)).set("X-CSRF-Token", await storage.generateCsrfToken(u.id, u.sessionToken))
    .send({ latitude, longitude });
}

async function patchLocation(u: TestUser, body: object) {
  return request(app).patch("/api/users/me")
    .set("Cookie", cookie(u)).set("X-CSRF-Token", await storage.generateCsrfToken(u.id, u.sessionToken))
    .send(body);
}

describe("location change limit", () => {
  it("allows 10 changes an hour and refuses the 11th", async () => {
    const u = await createAuthedUser();
    for (let i = 0; i < 10; i++) {
      expect((await setLocation(u, 10 + i, 20)).status).toBe(200);
    }
    const res = await setLocation(u, 20, 20);
    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/location/i);
    expect(res.body.code).toBe("LOCATION_LIMIT");
    expect(+res.headers["retry-after"]).toBeGreaterThan(3500);
    const refused = await patchLocation(u, { country: "India", city: "Delhi" });
    expect(refused.body.resetAt).toBe(res.body.resetAt);
    expect((await storage.getUser(u.id))?.latitude).toBe(19);
  });

  it("does not count sending the same place again", async () => {
    const u = await createAuthedUser();
    for (let i = 0; i < 15; i++) {
      expect((await setLocation(u, 23.81, 90.41)).status).toBe(200);
    }
  });

  it("counts changes made through PATCH /api/users/me too", async () => {
    const u = await createAuthedUser();
    for (let i = 0; i < 5; i++) expect((await setLocation(u, 10 + i, 20)).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await patchLocation(u, { latitude: 15 + i, longitude: 20 })).status).toBe(200);
    // Keep each step below the separate sudden-jump threshold.
    const res = await patchLocation(u, { latitude: 20, longitude: 20 });
    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/change your location/i);
  });

  it("does not limit profile edits that leave the location alone", async () => {
    const u = await createAuthedUser();
    for (let i = 0; i < 10; i++) expect((await setLocation(u, 10 + i, 20)).status).toBe(200);
    expect((await patchLocation(u, { bio: "just a bio change" })).status).toBe(200);
  });
});
