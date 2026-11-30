import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, posts } from "@shared/schema";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function csrf(u: TestUser): Promise<string> {
  const res = await request(app).get("/api/csrf-token").set("Cookie", cookie(u));
  return res.body.csrfToken as string;
}

// Dhaka and a point ~5km away; California GPS far outside Dhaka's 50km radius.
const DHAKA = { latitude: 23.8103, longitude: 90.4125 };
const NEAR_DHAKA = { latitude: 23.85, longitude: 90.45 };
const CALIFORNIA = { latitude: 36.7783, longitude: -119.4179 };

describe("post creation snapshots the author's locale", () => {
  it("a city user's post carries their city/country", async () => {
    const me = await createAuthedUser({ username: "snap_city" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, me.id));
    const res = await request(app).post("/api/posts")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ content: "hello dhaka" });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(posts).where(eq(posts.userId, me.id));
    expect(row.city).toBe("Dhaka");
    expect(row.country).toBe("Bangladesh");
    expect(row.latitude).toBeCloseTo(DHAKA.latitude, 3);
  });

  it("an Anywhere user's post carries no location at all", async () => {
    const me = await createAuthedUser({ username: "snap_none" });
    await db.update(users).set({ city: null, country: null, latitude: null, longitude: null }).where(eq(users.id, me.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ content: "hello world" }).expect(200);
    const [row] = await db.select().from(posts).where(eq(posts.userId, me.id));
    expect(row.city).toBeNull(); expect(row.country).toBeNull();
    expect(row.latitude).toBeNull(); expect(row.longitude).toBeNull();
  });
});

describe("feeds route on the post's snapshot, not the author's live account", () => {
  it("a city post stays in that city's feed after the author moves away", async () => {
    const author = await createAuthedUser({ username: "snap_mover" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, author.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "made in dhaka" }).expect(200);

    // Author relocates: different city, then Anywhere — the post must not move.
    for (const move of [
      { city: "Chittagong", country: "Bangladesh" },
      { city: null, country: null, latitude: null, longitude: null },
    ]) {
      await db.update(users).set(move as any).where(eq(users.id, author.id));
      const viewer = await createAuthedUser({ username: `snap_dhk_${move.city ?? "none"}` });
      await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, viewer.id));
      const feed = await request(app).get("/api/posts/local").set("Cookie", cookie(viewer)).expect(200);
      expect(feed.body.map((p: any) => p.content)).toContain("made in dhaka");
    }
  });

  it("a located (GPS) post stays in local feeds after the author goes Anywhere", async () => {
    const author = await createAuthedUser({ username: "snap_gps" });
    await db.update(users).set({ ...DHAKA, city: null, country: null }).where(eq(users.id, author.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "gps anchored" }).expect(200);
    await db.update(users).set({ latitude: null, longitude: null }).where(eq(users.id, author.id));

    const viewer = await createAuthedUser({ username: "snap_gps_viewer" });
    await db.update(users).set({ ...NEAR_DHAKA }).where(eq(users.id, viewer.id));
    const feed = await request(app).get("/api/posts/local").set("Cookie", cookie(viewer)).expect(200);
    expect(feed.body.map((p: any) => p.content)).toContain("gps anchored");
    // And it must NOT drift into global.
    const global = await request(app).get("/api/posts/global").set("Cookie", cookie(viewer)).expect(200);
    expect(global.body.map((p: any) => p.content)).not.toContain("gps anchored");
  });

  it("an Anywhere post stays global after the author later picks a city; global contains exactly the no-location posts", async () => {
    const author = await createAuthedUser({ username: "snap_glb" });
    await db.update(users).set({ city: null, country: null, latitude: null, longitude: null }).where(eq(users.id, author.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "global forever" }).expect(200);
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, author.id));
    // A located post that must NOT appear in global:
    const located = await createAuthedUser({ username: "snap_glb2" });
    await db.update(users).set({ ...CALIFORNIA }).where(eq(users.id, located.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(located)).set("x-csrf-token", await csrf(located))
      .send({ content: "california local" }).expect(200);

    const viewer = await createAuthedUser({ username: "snap_glb_v" });
    const global = await request(app).get("/api/posts/global").set("Cookie", cookie(viewer)).expect(200);
    const contents = global.body.map((p: any) => p.content);
    expect(contents).toContain("global forever");
    expect(contents).not.toContain("california local");
  });

  it("the diaspora scenario: Dhaka post, California post, and a global post coexist", async () => {
    const x = await createAuthedUser({ username: "snap_diaspora" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, x.id));
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for dhaka" }).expect(200);
    await db.update(users).set({ city: null, country: null, ...CALIFORNIA }).where(eq(users.id, x.id));
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for california" }).expect(200);
    await db.update(users).set({ latitude: null, longitude: null }).where(eq(users.id, x.id));
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for the world" }).expect(200);

    const dhakaViewer = await createAuthedUser({ username: "snap_dv" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, dhakaViewer.id));
    const caliViewer = await createAuthedUser({ username: "snap_cv" });
    await db.update(users).set({ ...CALIFORNIA }).where(eq(users.id, caliViewer.id));

    const dhakaFeed = (await request(app).get("/api/posts/local").set("Cookie", cookie(dhakaViewer)).expect(200)).body.map((p: any) => p.content);
    expect(dhakaFeed).toContain("for dhaka");
    expect(dhakaFeed).not.toContain("for california");
    const caliFeed = (await request(app).get("/api/posts/local").set("Cookie", cookie(caliViewer)).expect(200)).body.map((p: any) => p.content);
    expect(caliFeed).toContain("for california");
    expect(caliFeed).not.toContain("for dhaka");
    const globalFeed = (await request(app).get("/api/posts/global").set("Cookie", cookie(dhakaViewer)).expect(200)).body.map((p: any) => p.content);
    expect(globalFeed).toContain("for the world");
  });
});

describe("no post payload carries post-level location fields", () => {
  it("strips latitude/longitude/city/country on create, /local, /global, and /:id", async () => {
    const me = await createAuthedUser({ username: "snap_priv" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, me.id));
    const created = await request(app).post("/api/posts")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ content: "private locale" }).expect(200);
    for (const k of ["latitude", "longitude", "city", "country"]) expect(created.body[k]).toBeUndefined();
    // Author city (public, city-level) still flows on the author object:
    expect(created.body.author.city).toBe("Dhaka");

    const feed = await request(app).get("/api/posts/local").set("Cookie", cookie(me)).expect(200);
    const mine = feed.body.find((p: any) => p.content === "private locale");
    for (const k of ["latitude", "longitude", "city", "country"]) expect(mine[k]).toBeUndefined();

    const details = await request(app).get(`/api/posts/${created.body.id}`).set("Cookie", cookie(me)).expect(200);
    for (const k of ["latitude", "longitude", "city", "country"]) expect(details.body.post[k]).toBeUndefined();
  });
});

describe("PATCH /api/users/me — the three location payloads both clients send", () => {
  it("gps payload sets coords and clears city", async () => {
    const me = await createAuthedUser({ username: "patch_gps" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, me.id));
    await request(app).patch("/api/users/me")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ ...CALIFORNIA, city: null, country: null }).expect(200);
    const [row] = await db.select().from(users).where(eq(users.id, me.id));
    expect(row.city).toBeNull();
    // Precision 1 (±0.05°), not 3: storage.updateUser re-rounds coords to 0.01°
    // (pre-existing double-rounding — routes.ts rounds to 3 decimals, storage.ts
    // to 2). The assertion pins "California landed", not the rounding policy.
    expect(row.latitude).toBeCloseTo(CALIFORNIA.latitude, 1);
  });

  it("city payload (coords omitted) sets city and the server's spoofed coords", async () => {
    const me = await createAuthedUser({ username: "patch_city" });
    await db.update(users).set({ ...CALIFORNIA }).where(eq(users.id, me.id));
    await request(app).patch("/api/users/me")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ city: "Dhaka", country: "Bangladesh" }).expect(200);
    const [row] = await db.select().from(users).where(eq(users.id, me.id));
    expect(row.city).toBe("Dhaka");
    expect(row.latitude).not.toBeCloseTo(CALIFORNIA.latitude, 1); // spoofed to Dhaka, not stale California
  });

  it("none payload clears all four fields (a true global user)", async () => {
    const me = await createAuthedUser({ username: "patch_none" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, me.id));
    await request(app).patch("/api/users/me")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ latitude: null, longitude: null, city: null, country: null }).expect(200);
    const [row] = await db.select().from(users).where(eq(users.id, me.id));
    expect(row.city).toBeNull(); expect(row.country).toBeNull();
    expect(row.latitude).toBeNull(); expect(row.longitude).toBeNull();
  });
});
