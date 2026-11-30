import { randomInt } from "crypto";
import { and, eq, isNull, desc } from "drizzle-orm";
import { db } from "./db";
import { inviteCodes, users } from "../shared/schema";

// Ambiguity-free: no 0, O, 1, I, L.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/**
 * True when the closed-beta invite gate is on. Default-off (unset/empty/falsey),
 * but accepts the common truthy set so a reasonable operator value (1/yes/on, or
 * stray whitespace/case) can't silently leave this load-bearing control open.
 * The resolved state is logged at startup (server/index.ts) as the real safety net.
 */
export function isInviteGateEnabled(): boolean {
  const v = (process.env.INVITE_GATE_ENABLED ?? "").trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

/** 8 chars from the ambiguity-free alphabet (stored normalized, no hyphen). */
export function generateCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

/** Uppercase + strip anything that isn't A-Z/0-9 (removes the display hyphen/spaces). */
export function normalizeCode(raw: string): string {
  return (raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Display form: XXXX-XXXX. */
export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

const CLAIMABLE = (code: string) =>
  and(eq(inviteCodes.code, code), eq(inviteCodes.revoked, false), isNull(inviteCodes.usedByUserId), isNull(inviteCodes.usedAt));

/** Read-only validity check (no consume). `code` must already be normalized. */
export async function isCodeValid(code: string): Promise<boolean> {
  if (!code) return false;
  const [row] = await db.select({ id: inviteCodes.id }).from(inviteCodes).where(CLAIMABLE(code)).limit(1);
  return !!row;
}

/** Atomically claim a code for a user. Returns true iff a claimable row matched. `code` normalized. */
export async function claimInviteCode(code: string, userId: string): Promise<boolean> {
  if (!code) return false;
  const claimed = await db.update(inviteCodes)
    .set({ usedByUserId: userId, usedAt: new Date() })
    .where(CLAIMABLE(code))
    .returning({ id: inviteCodes.id });
  return claimed.length > 0;
}

/** Mint N codes (optionally labelled); returns the normalized codes. */
export async function mintCodes(count: number, label?: string): Promise<string[]> {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const code = generateCode();
    await db.insert(inviteCodes).values({ code, label: label ?? null });
    codes.push(code);
  }
  return codes;
}

/** List all codes with status + which username (if any) used them. */
export async function listCodes(): Promise<Array<{ code: string; status: string; usedBy: string | null; createdAt: Date }>> {
  const rows = await db
    .select({
      code: inviteCodes.code,
      revoked: inviteCodes.revoked,
      usedByUserId: inviteCodes.usedByUserId,
      createdAt: inviteCodes.createdAt,
      username: users.username,
    })
    .from(inviteCodes)
    .leftJoin(users, eq(users.id, inviteCodes.usedByUserId))
    .orderBy(desc(inviteCodes.createdAt));
  return rows.map((r) => ({
    code: r.code,
    status: r.revoked ? "revoked" : r.usedByUserId ? "used" : "unused",
    usedBy: r.username ?? null,
    createdAt: r.createdAt,
  }));
}

/** Revoke an unused code. Returns true if a row was changed. `code` normalized. */
export async function revokeCode(code: string): Promise<boolean> {
  const updated = await db.update(inviteCodes)
    .set({ revoked: true })
    .where(and(eq(inviteCodes.code, code), isNull(inviteCodes.usedByUserId)))
    .returning({ id: inviteCodes.id });
  return updated.length > 0;
}
