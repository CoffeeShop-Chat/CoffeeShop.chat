import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { LOCATIONS, users, posts } from "@shared/schema";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { eq } from "drizzle-orm";
import { sessionCache } from "../../server/sessionCache";

/** Write a user row directly, then drop it from the session cache (a raw write bypasses storage). */
async function setUser(id: string, values: Partial<typeof users.$inferInsert>) {
  await db.update(users).set(values).where(eq(users.id, id));
  sessionCache.invalidateUser(id);
}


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
    await setUser(me.id, { city: "Dhaka", country: "Bangladesh", ...DHAKA });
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
    await setUser(me.id, { city: null, country: null, latitude: null, longitude: null });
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
    await setUser(author.id, { city: "Dhaka", country: "Bangladesh", ...DHAKA });
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "made in dhaka" }).expect(200);

    // Author relocates: different city, then Anywhere — the post must not move.
    for (const move of [
      { city: "Chittagong", country: "Bangladesh" },
      { city: null, country: null, latitude: null, longitude: null },
    ]) {
      await setUser(author.id, move as any);
      const viewer = await createAuthedUser({ username: `snap_dhk_${move.city ?? "none"}` });
      await setUser(viewer.id, { city: "Dhaka", country: "Bangladesh", ...DHAKA });
      const feed = await request(app).get("/api/posts/local").set("Cookie", cookie(viewer)).expect(200);
      expect(feed.body.map((p: any) => p.content)).toContain("made in dhaka");
    }
  });

  it("a located (GPS) post stays in local feeds after the author goes Anywhere", async () => {
    const author = await createAuthedUser({ username: "snap_gps" });
    await setUser(author.id, { ...DHAKA, city: null, country: null });
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "gps anchored" }).expect(200);
    await setUser(author.id, { latitude: null, longitude: null });

    const viewer = await createAuthedUser({ username: "snap_gps_viewer" });
    await setUser(viewer.id, { ...NEAR_DHAKA });
    const feed = await request(app).get("/api/posts/local").set("Cookie", cookie(viewer)).expect(200);
    expect(feed.body.map((p: any) => p.content)).toContain("gps anchored");
    // And it must NOT drift into global.
    const global = await request(app).get("/api/posts/global").set("Cookie", cookie(viewer)).expect(200);
    expect(global.body.map((p: any) => p.content)).not.toContain("gps anchored");
  });

  it("an Anywhere post stays global after the author later picks a city; global contains exactly the no-location posts", async () => {
    const author = await createAuthedUser({ username: "snap_glb" });
    await setUser(author.id, { city: null, country: null, latitude: null, longitude: null });
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "global forever" }).expect(200);
    await setUser(author.id, { city: "Dhaka", country: "Bangladesh", ...DHAKA });
    // A located post that must NOT appear in global:
    const located = await createAuthedUser({ username: "snap_glb2" });
    await setUser(located.id, { ...CALIFORNIA });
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
    await setUser(x.id, { city: "Dhaka", country: "Bangladesh", ...DHAKA });
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for dhaka" }).expect(200);
    await setUser(x.id, { city: null, country: null, ...CALIFORNIA });
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for california" }).expect(200);
    await setUser(x.id, { latitude: null, longitude: null });
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for the world" }).expect(200);

    const dhakaViewer = await createAuthedUser({ username: "snap_dv" });
    await setUser(dhakaViewer.id, { city: "Dhaka", country: "Bangladesh", ...DHAKA });
    const caliViewer = await createAuthedUser({ username: "snap_cv" });
    await setUser(caliViewer.id, { ...CALIFORNIA });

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
    await setUser(me.id, { city: "Dhaka", country: "Bangladesh", ...DHAKA });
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
    await setUser(me.id, { city: "Dhaka", country: "Bangladesh" });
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
    await setUser(me.id, { ...CALIFORNIA });
    await request(app).patch("/api/users/me")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ city: "Dhaka", country: "Bangladesh" }).expect(200);
    const [row] = await db.select().from(users).where(eq(users.id, me.id));
    expect(row.city).toBe("Dhaka");
    expect(row.latitude).not.toBeCloseTo(CALIFORNIA.latitude, 1); // spoofed to Dhaka, not stale California
  });

  it("none payload clears all four fields (a true global user)", async () => {
    const me = await createAuthedUser({ username: "patch_none" });
    await setUser(me.id, { city: "Dhaka", country: "Bangladesh", ...DHAKA });
    await request(app).patch("/api/users/me")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ latitude: null, longitude: null, city: null, country: null }).expect(200);
    const [row] = await db.select().from(users).where(eq(users.id, me.id));
    expect(row.city).toBeNull(); expect(row.country).toBeNull();
    expect(row.latitude).toBeNull(); expect(row.longitude).toBeNull();
  });
});

describe("confirmed posting destination", () => {
  it("rejects stale drafts even if a second tab moved after authentication", async () => {
    const u = await createAuthedUser();
    const headers = { Cookie: cookie(u), "X-CSRF-Token": await csrf(u) };
    const move = (city: string) => request(app).patch("/api/users/me").set(headers)
      .send({ city, country: "India" }).expect(200);
    const mumbai = (await move("Mumbai")).body.locationVersion;
    const delhi = (await move("Delhi")).body.locationVersion;
    expect(mumbai).toBeTruthy();
    expect(mumbai).not.toEqual(delhi);
    const send = (expectedLocationVersion: string) => request(app).post("/api/posts")
      .set(headers).send({ content: "draft", expectedLocationVersion });
    expect((await send(mumbai).expect(409)).body.code).toBe("LOCATION_CHANGED");
    await request(app).get("/api/users/me").set(headers).expect(200);
    // A different worker may have a stale session cache. Bypass invalidation
    // here deliberately to exercise the transactional check at the write.
    await db.update(users).set({ city: "Mumbai" }).where(eq(users.id, u.id));
    await send(delhi).expect(409);
    expect(await db.select().from(posts)).toHaveLength(0);
    await setUser(u.id, { city: "Delhi" });
    await send(delhi).expect(200);
    expect((await db.select().from(posts))[0].city).toBe("Delhi");
  });

  it("rejects mismatched city names and does not let stale GPS values override the selected city", async () => {
    const u = await createAuthedUser();
    const headers = { Cookie: cookie(u), "X-CSRF-Token": await csrf(u) };
    const patch = (city: string) => request(app).patch("/api/users/me").set(headers)
      .send({ city, country: "India", ...CALIFORNIA });
    await patch("Sydney").expect(400);
    const { body } = await patch("Delhi").expect(200);
    expect(body.city).toBe("Delhi");
    expect(body.latitude).toBeCloseTo(28.7, 1);
  });

  it("publishes, finds and replies to a post in every supported city", async () => {
    const seen = new Set<string>();
    for (const [country, cities] of Object.entries(LOCATIONS)) {
      for (const city of cities) {
        const join = async () => {
          const u = await createAuthedUser();
          const headers = { Cookie: cookie(u), "X-CSRF-Token": await csrf(u) };
          const { body } = await request(app).patch("/api/users/me").set(headers).send({ country, city }).expect(200);
          expect(body).toMatchObject({ city, country, latitude: expect.any(Number), longitude: expect.any(Number) });
          return { headers, version: body.locationVersion };
        };
        const author = await join();
        const reader = await join();
        expect(author.version).toBeTruthy();
        seen.add(author.version);
        const { body } = await request(app).post("/api/posts").set(author.headers)
          .send({ content: "Good morning", expectedLocationVersion: author.version }).expect(200);
        const [row] = await db.select().from(posts).where(eq(posts.id, body.id));
        expect(row).toMatchObject({ country, city });
        const feed = await request(app).get("/api/posts/local").set(reader.headers).expect(200);
        // Even nearby cities such as Metro Manila and Quezon City stay separate.
        expect(feed.body.map((item: any) => item.id)).toEqual([body.id]);
        await request(app).post(`/api/posts/${body.id}/comments`).set(reader.headers)
          .send({ content: "Hello there" }).expect(201);
      }
    }
    expect(seen.size).toBe(Object.values(LOCATIONS).flat().length);
  }, 90_000);
});
