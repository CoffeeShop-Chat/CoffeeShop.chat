/** Duel list rows carry the duel's real expiry, so the screens stop guessing it. */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser, cookie } from "../helpers/auth";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createDuel } from "../../server/duelEngine";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); await seedTriviaQuestionsIfEmpty(); });

describe("GET /api/duels", () => {
  it("includes each duel's expiresAt", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    const res = await request(app).get("/api/duels").set("Cookie", cookie(a));
    expect(res.status).toBe(200);
    const row = res.body.duels.find((d: any) => d.id === duel.id);
    expect(new Date(row.expiresAt).getTime()).toBe(new Date(duel.expiresAt as any).getTime());
  });
});
