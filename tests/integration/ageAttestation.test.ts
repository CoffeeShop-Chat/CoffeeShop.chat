import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

describe("18+ attestation at anonymous account creation", () => {
  it("rejects creation when ageAttested is missing", async () => {
    const res = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "noattest", interests: ["coffee"] });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/18/);
  });

  it("rejects creation when ageAttested is not true", async () => {
    const res = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "falseattest", interests: ["coffee"], ageAttested: false });
    expect(res.status).toBe(400);
  });

  it("creates the account and records age_attested_at when ageAttested is true", async () => {
    const res = await request(app)
      .post("/api/users/anonymous")
      .send({ username: "goodattest", interests: ["coffee"], ageAttested: true });
    expect(res.status).toBeLessThan(400);
    const [row] = await db.select().from(users).where(eq(users.id, res.body.user.id));
    expect(row.ageAttestedAt).toBeInstanceOf(Date);
  });
});
