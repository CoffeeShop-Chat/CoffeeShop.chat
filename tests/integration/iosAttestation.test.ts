import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, appAttestKeys } from "@shared/schema";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";
import { setAppAttestConfig, type VerifyAttestation } from "../../server/appleAppAttest";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });
afterEach(() => setAppAttestConfig(null));

async function seedUser(username: string, registered = true) {
  const [user] = await db.insert(users).values({ username, isRegistered: registered }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  return { user, sessionToken };
}
async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}
const okAttestation: VerifyAttestation = async () => ({ publicKey: "PUB", signCount: 0 });
function configure(verify: VerifyAttestation = okAttestation) {
  setAppAttestConfig({ appId: "TEAMID.chat.coffeeshop.app", verifyAttestation: verify });
}
async function getChallenge(token: string): Promise<string> {
  const res = await request(app).post("/api/attestation/ios/challenge")
    .set("Cookie", `sessionToken=${token}`).set("x-csrf-token", await csrf(token)).send({});
  return res.body.challenge as string;
}

describe("POST /api/attestation/ios/challenge", () => {
  it("503 when App Attest is unconfigured", async () => {
    setAppAttestConfig(null);
    const { sessionToken } = await seedUser("c_noconf");
    const res = await request(app).post("/api/attestation/ios/challenge")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({});
    expect(res.status).toBe(503);
  });
  it("issues a challenge when configured", async () => {
    configure();
    const { sessionToken } = await seedUser("c_ok");
    const res = await request(app).post("/api/attestation/ios/challenge")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({});
    expect(res.status).toBe(200);
    expect(typeof res.body.challenge).toBe("string");
    expect(res.body.challenge.length).toBeGreaterThan(20);
  });
});

describe("POST /api/attestation/ios/register", () => {
  it("registers a key for a valid attestation + challenge", async () => {
    configure();
    const { user, sessionToken } = await seedUser("r_ok");
    const challenge = await getChallenge(sessionToken);
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "key-1", attestation: "ATT", challenge });
    expect(res.status).toBe(200);
    expect(res.body.registered).toBe(true);
    const [row] = await db.select().from(appAttestKeys).where(eq(appAttestKeys.keyId, "key-1"));
    expect(row.userId).toBe(user.id);
    expect(row.publicKey).toBe("PUB");
  });

  it("400 when the challenge is missing/already used", async () => {
    configure();
    const { sessionToken } = await seedUser("r_badchal");
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "key-x", attestation: "ATT", challenge: "never-issued" });
    expect(res.status).toBe(400);
  });

  it("400 when the attestation is invalid (verifyAttestation throws)", async () => {
    configure(async () => { throw new Error("bad attestation"); });
    const { sessionToken } = await seedUser("r_badatt");
    const challenge = await getChallenge(sessionToken);
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "key-2", attestation: "ATT", challenge });
    expect(res.status).toBe(400);
  });

  it("409 when the keyId is already owned by another user", async () => {
    configure();
    const other = await seedUser("r_owner");
    await storage.createAppAttestKey({ userId: other.user.id, keyId: "shared-key", publicKey: "P", signCount: 0 });
    const { sessionToken } = await seedUser("r_thief");
    const challenge = await getChallenge(sessionToken);
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "shared-key", attestation: "ATT", challenge });
    expect(res.status).toBe(409);
  });

  it("same-user re-attest upserts (200)", async () => {
    configure(async () => ({ publicKey: "PUB2", signCount: 0 }));
    const { user, sessionToken } = await seedUser("r_reattest");
    await storage.createAppAttestKey({ userId: user.id, keyId: "key-3", publicKey: "OLD", signCount: 9 });
    const challenge = await getChallenge(sessionToken);
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "key-3", attestation: "ATT", challenge });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(appAttestKeys).where(eq(appAttestKeys.keyId, "key-3"));
    expect(row.publicKey).toBe("PUB2");
  });
});
