// The app's chat window shows who you are talking to: the facts of the Discover
// card, for this viewer. GET /api/users/:id/card must give those and no more.
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser, cookie } from "../helpers/auth";
import { storage } from "../../server/storage";
import { userInterests } from "@shared/schema";
import { cardDistanceKm, uniqueInterests } from "../../server/personCard";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

const interests = (userId: string, list: string[]) =>
  db.insert(userInterests).values(list.map((interest) => ({ userId, interest })));
const card = (viewer: Awaited<ReturnType<typeof createAuthedUser>>, id: string) =>
  request(app).get(`/api/users/${id}/card`).set("Cookie", cookie(viewer));

describe("GET /api/users/:id/card", () => {
  it("gives the Discover facts: profile, interests once, match for this viewer", async () => {
    const viewer = await createAuthedUser(), other = await createAuthedUser();
    await storage.updateUser(other.id, { ageRange: "26-35", gender: "Female", bio: "Night-shift nurse." } as any);
    await interests(viewer.id, ["Movies", "Technology"]);
    await interests(other.id, ["Movies", "Sports", "Movies"]);
    const res = await card(viewer, other.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: other.id, username: other.username, ageRange: "26-35", gender: "Female", bio: "Night-shift nurse.",
      interests: ["Movies", "Sports"], sharedInterests: ["Movies"], distance: null, badgeCount: 0, primaryBadge: null,
    });
    expect(res.body.matchPercentage).toBeGreaterThan(0);
    expect(res.headers["cache-control"]).toContain("no-store");
  });

  it("never carries coordinates, the sign-up network or private state", async () => {
    const viewer = await createAuthedUser(), other = await createAuthedUser();
    await storage.updateUser(other.id, { latitude: 23.78, longitude: 90.407 } as any);
    const res = await card(viewer, other.id);
    for (const key of ["latitude", "longitude", "signupIpHash", "email", "tier", "ghostMode", "beanBalance", "joinedVia"]) {
      expect(res.body, key).not.toHaveProperty(key);
    }
  });

  it("a distance range, never the distance, and only between two GPS positions inside the discovery radius", async () => {
    const viewer = await createAuthedUser(), near = await createAuthedUser(), far = await createAuthedUser();
    await storage.updateUser(viewer.id, { latitude: 23.78, longitude: 90.407 } as any);
    await storage.updateUser(near.id, { latitude: 23.80, longitude: 90.407 } as any);
    await storage.updateUser(far.id, { latitude: 22.35, longitude: 91.78 } as any); // another city
    expect((await card(viewer, near.id)).body).toMatchObject({ distance: 10, distanceBand: "under10" });
    expect((await card(viewer, far.id)).body).toMatchObject({ distance: null, distanceBand: null });
    // A viewer with no position learns no distance at all.
    const nowhere = await createAuthedUser();
    expect((await card(nowhere, near.id)).body.distance).toBeNull();
  });

  it("the online hint follows the person's own setting", async () => {
    const viewer = await createAuthedUser(), other = await createAuthedUser();
    await storage.updateUser(other.id, { showOnlineStatus: false } as any);
    expect((await card(viewer, other.id)).body.lastActive).toBeNull();
  });

  it("404 for someone ignored in either direction, an unknown id, or a malformed one", async () => {
    const viewer = await createAuthedUser(), other = await createAuthedUser();
    await storage.ignoreUser(other.id, viewer.id);
    expect((await card(viewer, other.id)).status).toBe(404);
    expect((await card(viewer, "11111111-1111-4111-8111-111111111111")).status).toBe(404);
    expect((await card(viewer, "not-an-id")).status).toBe(404);
  });

  // The profile payload carries the stored number (average x 100); only the
  // rating endpoint answers in stars. The app showed "500.0 from 1 rating".
  it("averageRating is the stored number, as in every other profile payload", async () => {
    const viewer = await createAuthedUser(), person = await createAuthedUser();
    await storage.updateUser(person.id, { averageRating: 450, ratingCount: 2 } as any);
    const res = await card(viewer, person.id);
    expect(res.body.averageRating).toBe(450);
    expect(res.body.ratingCount).toBe(2);
    const stars = await request(app).get(`/api/users/${person.id}/rating`).set("Cookie", cookie(viewer));
    expect(stars.body).toEqual({ rating: 4.5, count: 2 });
  });

  it("needs a signed-in viewer", async () => {
    const other = await createAuthedUser();
    expect((await request(app).get(`/api/users/${other.id}/card`)).status).toBe(401);
  });
});

describe("cardDistanceKm", () => {
  const dhaka = { latitude: 23.78, longitude: 90.407 };
  it("null when either side has no position, or the person is in ghost mode", () => {
    expect(cardDistanceKm({ latitude: null, longitude: null }, dhaka)).toBeNull();
    expect(cardDistanceKm(dhaka, { latitude: null, longitude: null })).toBeNull();
    expect(cardDistanceKm(dhaka, { ...dhaka, ghostMode: true })).toBeNull();
  });
  it("0 in the same square of the grid; null beyond the radius", () => {
    expect(cardDistanceKm(dhaka, { latitude: 23.7801, longitude: 90.4071 })).toBe(0);
    expect(cardDistanceKm(dhaka, { latitude: 24.9, longitude: 91.87 })).toBeNull();
  });
});

describe("uniqueInterests", () => {
  it("keeps the first of each, in order", () => {
    expect(uniqueInterests(["Movies", "Sports", "Movies", "Art", "Sports"])).toEqual(["Movies", "Sports", "Art"]);
  });
});
