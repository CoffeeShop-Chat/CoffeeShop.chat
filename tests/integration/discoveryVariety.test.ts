// The people list: widening in a quiet area and what it must never reveal.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { bannedUsers, botUsers, moderationActions, userReports, users } from "@shared/schema";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { cookie, createAuthedUser, type TestUser } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(resetDb);

const here = { latitude: 23.8, longitude: 90.4 };
const km = (distance: number) => ({ latitude: 23.8 + distance / 111.19, longitude: 90.4 });
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

async function person(values: Partial<typeof users.$inferInsert> = {}) {
  const user = await createAuthedUser();
  if (Object.keys(values).length) await db.update(users).set(values).where(eq(users.id, user.id));
  return user;
}
async function list(viewer: TestUser, query = "") {
  const res = await request(app).get(`/api/users/active${query}`).set("Cookie", cookie(viewer)).expect(200);
  return res.body as { users: any[]; pagination: { total: number } };
}
const find = (body: { users: any[] }, user: TestUser) => body.users.find((u) => u.id === user.id);

describe("a quiet area", () => {
  it("goes on with people earlier, further away and without a location", async () => {
    const me = await person(here);
    const near = await person(km(5));
    const earlier = await person({ ...km(5), lastActive: hoursAgo(5) });
    const region = await person(km(80));
    const far = await person(km(250));
    const world = await person({ latitude: 51.5, longitude: -0.1 });
    const nowhere = await person();
    const longAgo = await person({ ...km(5), lastActive: hoursAgo(25) });

    const body = await list(me);
    expect(body.users.map((u) => u.id).slice(0, 4)).toEqual([near.id, earlier.id, region.id, far.id]);
    expect(find(body, near)).toMatchObject({ section: "nearby", distanceBand: "under10", distance: 10 });
    expect(find(body, earlier)).toMatchObject({ section: "around", distanceBand: "under10" });
    expect(find(body, region)).toMatchObject({ section: "around", distanceBand: "under100", distance: 100 });
    expect(find(body, far)).toMatchObject({ section: "around", distanceBand: "over100", distance: null });
    expect(find(body, world)).toMatchObject({ section: "around", distanceBand: "over100" });
    expect(find(body, nowhere)).toMatchObject({ section: "around", distanceBand: null, distance: null });
    expect(find(body, longAgo)).toBeUndefined();
  });

  it("never tells when someone around was last active, or how far anyone is", async () => {
    const me = await person(here);
    const near = await person(km(7));
    const around = await person({ ...km(33), lastActive: hoursAgo(3) });
    const body = await list(me);
    expect(find(body, near).lastActive).toBeTruthy();
    expect(find(body, around).lastActive).toBeNull();
    for (const u of body.users) {
      expect([10, 50, 100, null]).toContain(u.distance);
      for (const key of ["latitude", "longitude", "step", "isNewcomer", "hasBadge"]) expect(u).not.toHaveProperty(key);
    }
    const matches = await request(app).get("/api/matches").set("Cookie", cookie(me)).expect(200);
    expect(matches.body.matches.find((m: any) => m.username === near.username)).toMatchObject({ distance: 10, distanceBand: "under10" });
  });

  it("does not tell when a person was here through their profile or chat card either", async () => {
    const me = await person(here);
    const online = await person(here);
    const earlier = await person({ ...km(200), lastActive: hoursAgo(3) });
    for (const path of ["", "/card"]) {
      const read = async (user: TestUser) =>
        (await request(app).get(`/api/users/${user.id}${path}`).set("Cookie", cookie(me)).expect(200)).body.lastActive;
      expect(await read(earlier)).toBeNull();
      expect(await read(online)).toBeTruthy();
    }
  });

  it("leaves out ghosts, ignored, banned, safety-held and bot accounts", async () => {
    const me = await person(here);
    const away = { ...km(200), lastActive: hoursAgo(2) };
    const shown = await person(away);
    const [ghost, ignored, ignoring, banned, unbanned, held, bot] =
      await Promise.all(Array.from({ length: 7 }, () => person(away)));
    await db.update(users).set({ ghostMode: true }).where(eq(users.id, ghost.id));
    await storage.ignoreUser(me.id, ignored.id);
    await storage.ignoreUser(ignoring.id, me.id);
    await db.insert(bannedUsers).values([
      { userId: banned.id, reason: "test" },
      { userId: unbanned.id, reason: "test", expiresAt: hoursAgo(1) },
    ]);
    const [report] = await db.insert(userReports).values({
      reporterId: shown.id, reportedUserId: held.id, reasons: ["safety: exploitation"], contextType: "auto", status: "pending",
    } as any).returning();
    await db.insert(moderationActions).values({
      userId: held.id, action: "restrict", source: "auto", reason: "test", reportId: report.id, createdAt: new Date(),
      expiresAt: new Date(Date.now() + 3_600_000),
    } as any);
    await db.insert(botUsers).values({ userId: bot.id, botType: "duelbot" });

    const ids = (await list(me)).users.map((u) => u.id);
    expect(ids.sort()).toEqual([shown.id, unbanned.id].sort());
  });

  it("applies the interest filter to every step", async () => {
    const me = await person(here);
    const reader = await person(km(200));
    await person(km(200));
    await storage.setUserInterests(reader.id, ["Music"]);
    expect((await list(me, "?interests=Music")).users.map((u) => u.id)).toEqual([reader.id]);
  });

  it("shows a viewer without a location the people who have one", async () => {
    const me = await person();
    const same = await person();
    const located = await person(here);
    const body = await list(me);
    expect(find(body, same).section).toBe("nearby");
    expect(find(body, located)).toMatchObject({ section: "around", distanceBand: null });
  });
});

describe("limits", () => {
  const many = (n: number, values: Partial<typeof users.$inferInsert>) => db.insert(users).values(
    Array.from({ length: n }, (_, i) => ({ username: `crowd_${i}_${values.latitude}`, isRegistered: false, lastActive: new Date(), ...values })) as any);

  it("adds nobody when 20 people are near", async () => {
    const me = await person(here);
    await many(20, km(5));
    await many(5, km(200));
    const body = await list(me);
    expect(body.pagination.total).toBe(20);
    expect(body.users.every((u) => u.section === "nearby")).toBe(true);
  });

  it("stops a widened list at 48 people", async () => {
    const me = await person(here);
    await many(3, km(5));
    await many(70, km(200));
    const body = await list(me);
    expect(body.pagination.total).toBe(48);
    expect(body.users.filter((u) => u.section === "nearby")).toHaveLength(3);
  });

  it("gives every person once across pages in a busy area", async () => {
    const me = await person(here);
    await many(120, km(5));
    const pages = await Promise.all([1, 2, 3].map((page) => list(me, `?page=${page}`)));
    const ids = pages.flatMap((page) => page.users.map((u) => u.id));
    expect(ids).toHaveLength(120);
    expect(new Set(ids).size).toBe(120);
  });
});
