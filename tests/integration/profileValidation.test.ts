import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, userInterests } from "@shared/schema";
import { AGE_RANGES, GENDERS } from "@shared/constants";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";
import { normalizeDemographics } from "../../server/migrations/normalizeDemographics";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

// Seed a user + real anonymous session directly (bypass createUserLimiter).
async function seedUser(username: string, fields: Partial<typeof users.$inferInsert> = {}) {
  const [user] = await db.insert(users).values({ username, ...fields }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  return { user, sessionToken };
}
async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}
async function putProfile(token: string, body: Record<string, unknown>) {
  return request(app)
    .put("/api/users/profile")
    .set("Cookie", `sessionToken=${token}`)
    .set("x-csrf-token", await csrf(token))
    .send(body);
}

describe("PUT /api/users/profile — demographic enum validation", () => {
  it("rejects a non-enum ageRange (e.g. raw age \"25\") with 400", async () => {
    const { sessionToken } = await seedUser("age_bad");
    const res = await putProfile(sessionToken, { ageRange: "25" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Invalid age range. Must be one of: " + AGE_RANGES.join(", "));
  });

  it("rejects a non-enum gender (e.g. \"weird-gender\") with 400", async () => {
    const { sessionToken } = await seedUser("gender_bad");
    const res = await putProfile(sessionToken, { gender: "weird-gender" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Invalid gender. Must be one of: " + GENDERS.join(", "));
  });

  it("accepts every canonical ageRange value", async () => {
    for (const value of AGE_RANGES) {
      const { user, sessionToken } = await seedUser(`age_ok_${value.replace(/[^a-z0-9]/gi, "")}`);
      const res = await putProfile(sessionToken, { ageRange: value });
      expect(res.status).toBe(200);
      const [row] = await db.select().from(users).where(eq(users.id, user.id));
      expect(row.ageRange).toBe(value);
    }
  });

  it("accepts every canonical gender value", async () => {
    for (const value of GENDERS) {
      const { user, sessionToken } = await seedUser(`gender_ok_${value.replace(/[^a-z0-9]/gi, "")}`);
      const res = await putProfile(sessionToken, { gender: value });
      expect(res.status).toBe(200);
      const [row] = await db.select().from(users).where(eq(users.id, user.id));
      expect(row.gender).toBe(value);
    }
  });

  it("null clears ageRange and gender (the clear-the-field path still works)", async () => {
    const { user, sessionToken } = await seedUser("clear_null", { ageRange: "18-25", gender: "Male" });
    const res = await putProfile(sessionToken, { ageRange: null, gender: null });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row.ageRange).toBeNull();
    expect(row.gender).toBeNull();
  });

  it("empty string clears ageRange and gender (falsy → null, as before)", async () => {
    const { user, sessionToken } = await seedUser("clear_empty", { ageRange: "26-35", gender: "Female" });
    const res = await putProfile(sessionToken, { ageRange: "", gender: "" });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row.ageRange).toBeNull();
    expect(row.gender).toBeNull();
  });
});

describe("PUT /api/users/profile — interests deduplication", () => {
  it("persists exactly the deduplicated set when interests contain a repeat", async () => {
    const { user, sessionToken } = await seedUser("dedup_put");
    const res = await putProfile(sessionToken, { interests: ["Music", "Music", "Philosophy"] });
    expect(res.status).toBe(200);
    expect([...res.body.interests].sort()).toEqual(["Music", "Philosophy"]);

    const rows = await db.select().from(userInterests).where(eq(userInterests.userId, user.id));
    expect(rows.map(r => r.interest).sort()).toEqual(["Music", "Philosophy"]);
  });

  it("does not reject a submission whose duplicates collapse under the 10-interest cap", async () => {
    const { sessionToken } = await seedUser("dedup_cap");
    // 11 raw entries, but only 3 distinct — must not trip "Maximum 10 interests allowed."
    const res = await putProfile(sessionToken, {
      interests: ["Music", "Music", "Music", "Music", "Music", "Music", "Music", "Music", "Music", "Music", "Philosophy"],
    });
    expect(res.status).toBe(200);
    expect([...res.body.interests].sort()).toEqual(["Music", "Philosophy"]);
  });
});

describe("POST /api/users/anonymous — interests deduplication", () => {
  it("does not echo duplicate interests back in the account-creation response", async () => {
    const res = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "dedup_signup", interests: ["Music", "Music", "Philosophy"], ageAttested: true });
    expect(res.status).toBeLessThan(400);
    expect([...res.body.user.interests].sort()).toEqual(["Music", "Philosophy"]);

    const rows = await db.select().from(userInterests).where(eq(userInterests.userId, res.body.user.id));
    expect(rows.map(r => r.interest).sort()).toEqual(["Music", "Philosophy"]);
  });
});

describe("normalizeDemographics migration", () => {
  it("buckets numeric ages, canonicalizes gender casing, nulls garbage, leaves clean rows untouched", async () => {
    const { user: a } = await seedUser("mig_25", { ageRange: "25" });
    const { user: b } = await seedUser("mig_52", { ageRange: "52" });
    const { user: c } = await seedUser("mig_12", { ageRange: "12" });
    const { user: d } = await seedUser("mig_male", { gender: "male" });
    const { user: e } = await seedUser("mig_banana", { gender: "banana" });
    // Clean rows that must be left exactly as-is:
    const { user: f } = await seedUser("mig_clean_age", { ageRange: "36-45" });
    const { user: g } = await seedUser("mig_clean_gender", { gender: "Prefer not to say" });

    await normalizeDemographics();

    const get = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
    expect((await get(a.id)).ageRange).toBe("18-25");
    expect((await get(b.id)).ageRange).toBe("46+");
    expect((await get(c.id)).ageRange).toBeNull();
    expect((await get(d.id)).gender).toBe("Male");
    expect((await get(e.id)).gender).toBeNull();
    expect((await get(f.id)).ageRange).toBe("36-45");
    expect((await get(g.id)).gender).toBe("Prefer not to say");
  });

  it("nulls implausibly-large ages (birth years like \"1990\") instead of bucketing them into \"46+\"", async () => {
    const { user } = await seedUser("mig_birthyear", { ageRange: "1990" });
    await normalizeDemographics();
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row.ageRange).toBeNull();
  });

  it("buckets ages across the 26-35 and 36-45 boundaries", async () => {
    const { user: mid } = await seedUser("mig_30", { ageRange: "30" });
    const { user: hi } = await seedUser("mig_40", { ageRange: "40" });
    const { user: edge46 } = await seedUser("mig_46", { ageRange: "46" });
    await normalizeDemographics();
    const get = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
    expect((await get(mid.id)).ageRange).toBe("26-35");
    expect((await get(hi.id)).ageRange).toBe("36-45");
    expect((await get(edge46.id)).ageRange).toBe("46+");
  });

  it("is one-shot: a second run does not touch rows normalized (or re-dirtied) after the marker", async () => {
    const { user } = await seedUser("mig_once", { ageRange: "25" });
    await normalizeDemographics();
    // Re-dirty the row directly; a second run must NOT re-normalize it (marker present).
    await db.update(users).set({ ageRange: "99" }).where(eq(users.id, user.id));
    await normalizeDemographics();
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row.ageRange).toBe("99");
  });
});
