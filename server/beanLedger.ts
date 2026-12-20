// Beans economy: internal unit is "centibeans" (1 Bean = 100). Integer minor
// units (like cents) represent ¼ Bean exactly (25) and avoid float rounding.
export const BEAN_UNIT_CB = 100;

export const EARN_PER_ATTEMPT_CB = 25;  // ¼ Bean per question attempted
export const EARN_PER_WIN_CB = 100;     // 1 Bean per duel win
export const DAILY_EARN_CAP_CB = 5000;  // 50 Beans / rolling 24h

// Beans are earn-only (never sold), so plan prices are tuned to what play can
// actually earn: a won 5-question duel pays 2.25 Beans and the cap is 50/day, so
// a month of Pro is ~133 won duels (4-5 a day) and is reachable in 6 capped days.
export const PRO_PLAN_COST_CB = { day: 1_000, month: 30_000, year: 360_000 } as const; // 10 / 300 / 3,600 Beans
export const PRO_PLAN_DAYS = { day: 1, month: 30, year: 365 } as const;
export type ProPlan = keyof typeof PRO_PLAN_COST_CB;

/** Earn to credit given the raw amount and how much was already earned in the
 *  rolling window: never negative, never pushes the window total past the cap. */
export function clampEarn(rawCb: number, earnedWindowCb: number, capCb: number = DAILY_EARN_CAP_CB): number {
  return Math.max(0, Math.min(rawCb, capCb - earnedWindowCb));
}

import { db } from "./db";
import { sessionCache } from "./sessionCache";
import { users, beanTransactions, BEAN_REASONS, BEAN_REF_TYPES } from "@shared/schema";
import { eq, and, gt, sql } from "drizzle-orm";

export class InsufficientBeansError extends Error {
  constructor() { super("Insufficient Beans"); this.name = "InsufficientBeansError"; }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface BeanDelta {
  userId: string; amount: number;
  reason: (typeof BEAN_REASONS)[number];
  refType: (typeof BEAN_REF_TYPES)[number];
  refId: string;
}

/** Insert a ledger row + update users.beanBalance, atomically inside `tx`.
 *  Idempotent: a duplicate (refType,refId,reason,userId) is swallowed and the
 *  balance is NOT touched again. Throws InsufficientBeansError if a debit would
 *  drive the balance below 0. Locks the user row to serialize concurrent applies. */
export async function applyBeanDelta(tx: Tx, d: BeanDelta): Promise<{ applied: boolean; balanceAfter: number }> {
  const [u] = await tx.select({ balance: users.beanBalance }).from(users).where(eq(users.id, d.userId)).for("update");
  if (!u) throw new Error("applyBeanDelta: user not found");
  const newBalance = u.balance + d.amount;
  if (newBalance < 0) throw new InsufficientBeansError();
  const inserted = await tx.insert(beanTransactions)
    .values({ userId: d.userId, amount: d.amount, reason: d.reason, refType: d.refType, refId: d.refId, balanceAfter: newBalance })
    .onConflictDoNothing({ target: [beanTransactions.refType, beanTransactions.refId, beanTransactions.reason, beanTransactions.userId] })
    .returning({ id: beanTransactions.id });
  if (inserted.length === 0) return { applied: false, balanceAfter: u.balance };
  await tx.update(users).set({ beanBalance: newBalance }).where(eq(users.id, d.userId));
  // Runs inside the caller's transaction, so a request in that window may cache
  // the old balance for up to the cache TTL; the ledger, not req.user, is
  // authoritative for spends (row-locked above).
  sessionCache.invalidateUser(d.userId);
  return { applied: true, balanceAfter: newBalance };
}

export async function getBalance(userId: string): Promise<number> {
  const [u] = await db.select({ balance: users.beanBalance }).from(users).where(eq(users.id, userId));
  return u?.balance ?? 0;
}

/** Sum of earn within the rolling window — used by the daily cap. */
export async function sumRecentDuelEarn(userId: string, since: Date): Promise<number> {
  const [r] = await db.select({ total: sql<number>`COALESCE(SUM(${beanTransactions.amount}), 0)` })
    .from(beanTransactions)
    .where(and(eq(beanTransactions.userId, userId), eq(beanTransactions.reason, "duel_earn"), gt(beanTransactions.createdAt, since)));
  return Number(r?.total ?? 0);
}

/** Audit/repair: recompute balance from the ledger (not on the hot path). */
export async function recomputeBalance(userId: string): Promise<number> {
  const [r] = await db.select({ total: sql<number>`COALESCE(SUM(${beanTransactions.amount}), 0)` })
    .from(beanTransactions).where(eq(beanTransactions.userId, userId));
  return Number(r?.total ?? 0);
}
