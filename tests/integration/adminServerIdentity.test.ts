import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { storage } from "../../server/storage";
import { adminActionLogs, serverSettings } from "@shared/schema";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });

let adminCookie: string;
let csrf: string;
let adminId: string;
afterAll(async () => { await resetDb(); });
beforeEach(async () => {
  await resetDb();
  const seeded = await seedAdminSession();
  adminId = seeded.admin.userId;
  adminCookie = seeded.adminCookie;
  csrf = await storage.generateCsrfToken(seeded.admin.userId);
});

const IDENTITY = { name: "Riverside Café", operatorName: "Riverside Café Ltd", operatorContact: "hello@example.org" };
const put = (body: unknown) =>
  request(app).put("/api/admin/server-identity").set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send(body as object);

describe("authz", () => {
  it("rejects without an admin session", async () => {
    expect((await request(app).get("/api/admin/server-identity")).status).toBe(401);
    expect((await request(app).put("/api/admin/server-identity").send(IDENTITY)).status).toBe(401);
  });
  it("PUT requires a CSRF token", async () => {
    const r = await request(app).put("/api/admin/server-identity").set("Cookie", adminCookie).send(IDENTITY);
    expect(r.status).toBe(403);
  });
});

describe("GET /api/admin/server-identity", () => {
  it("is all-null until something is saved", async () => {
    const r = await request(app).get("/api/admin/server-identity").set("Cookie", adminCookie);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ name: null, operatorName: null, operatorContact: null });
  });
});

describe("PUT /api/admin/server-identity", () => {
  it("saves, and the public endpoint shows it immediately", async () => {
    const r = await put(IDENTITY);
    expect(r.status).toBe(200);
    expect(r.body).toEqual(IDENTITY);
    expect((await request(app).get("/api/admin/server-identity").set("Cookie", adminCookie)).body).toEqual(IDENTITY);
    const info = await request(app).get("/api/server-info");
    expect(info.body.name).toBe("Riverside Café");
    expect(info.body.operator).toEqual({ name: "Riverside Café Ltd", contact: "hello@example.org" });
  });

  it("stores blank text as null, and a second save replaces the first", async () => {
    await put(IDENTITY);
    const r = await put({ name: "  ", operatorName: "", operatorContact: null });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ name: null, operatorName: null, operatorContact: null });
    const rows = await db.select().from(serverSettings).where(eq(serverSettings.key, "identity"));
    expect(rows.length).toBe(1);
  });

  it("rejects text that is too long, naming the field, and stores nothing", async () => {
    const r = await put({ ...IDENTITY, name: "x".repeat(61) });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Invalid server details");
    expect(r.body.errors.map((e: any) => e.path[0])).toEqual(["name"]);
    expect((await db.select().from(serverSettings)).length).toBe(0);
  });

  it("writes an audit entry that does not contain the contact", async () => {
    await put(IDENTITY);
    const logs = await db.select().from(adminActionLogs);
    expect(logs.length).toBe(1);
    expect(logs[0].action).toBe("update_server_identity");
    expect(logs[0].targetType).toBe("server_settings");
    expect(logs[0].details).toEqual({ name: "Riverside Café", operatorName: "Riverside Café Ltd", hasContact: true });
    expect(JSON.stringify(logs[0])).not.toContain("hello@example.org");
  });

  it("stamps the saving admin on the settings row", async () => {
    await put(IDENTITY);
    const [row] = await db.select().from(serverSettings).where(eq(serverSettings.key, "identity"));
    expect(row.updatedBy).toBe(adminId);
  });

  it("leaves the joining rule alone (the two settings are separate rows)", async () => {
    await request(app).put("/api/admin/join-policy").set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send({ rule: "code" });
    await put(IDENTITY);
    expect((await request(app).get("/api/join/policy")).body.rule).toBe("code");
    expect((await db.select().from(serverSettings)).length).toBe(2);
  });
});
