import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { magicLinkTokens, users } from "@shared/schema";
import { storage } from "../../server/storage";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

describe("magic-link single-use (atomic)", () => {
  it("useMagicLinkToken succeeds once and fails the second time", async () => {
    const [u] = await db.insert(users).values({ username: "ml_test" }).returning();
    const token = "m".repeat(64);
    await db.insert(magicLinkTokens).values({
      userId: u.id, token, expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    });
    const first = await storage.useMagicLinkToken(token);
    const second = await storage.useMagicLinkToken(token);
    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it("useMagicLinkToken fails for an expired token", async () => {
    const [u] = await db.insert(users).values({ username: "ml_exp_test" }).returning();
    const token = "x".repeat(64);
    await db.insert(magicLinkTokens).values({
      userId: u.id, token, expiresAt: new Date(Date.now() - 1000),
    });
    expect(await storage.useMagicLinkToken(token)).toBe(false);
  });
});
