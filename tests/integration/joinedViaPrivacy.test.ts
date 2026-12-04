import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser, cookie } from "../helpers/auth";
import { users } from "@shared/schema";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

describe("joinedVia is moderator-only", () => {
  it("never appears in /me, another user's profile, or discovery", async () => {
    const target = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    const viewer = await createAuthedUser({ city: "Dhaka", country: "Bangladesh" });
    await db.update(users).set({ joinedVia: "nearby" }).where(eq(users.id, target.id));

    const me = await request(app).get("/api/users/me").set("Cookie", cookie(target));
    expect(me.status).toBe(200);
    expect(me.body.id ?? me.body.user?.id).toBe(target.id);
    expect(JSON.stringify(me.body)).not.toContain("joinedVia");
    expect(JSON.stringify(me.body)).not.toContain("joined_via");

    const other = await request(app).get(`/api/users/${target.id}`).set("Cookie", cookie(viewer));
    expect(other.status).toBe(200);
    expect(JSON.stringify(other.body)).toContain(target.id);
    expect(JSON.stringify(other.body)).not.toContain("joinedVia");
    expect(JSON.stringify(other.body)).not.toContain("joined_via");

    const active = await request(app).get("/api/users/active").set("Cookie", cookie(viewer));
    expect(active.status).toBe(200);
    expect(JSON.stringify(active.body)).toContain(target.id);
    expect(JSON.stringify(active.body)).not.toContain("joinedVia");
    expect(JSON.stringify(active.body)).not.toContain("joined_via");
  });
});
