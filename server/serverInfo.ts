// "About this server": who runs it, how to join, and what works here.
// GET /api/server-info lets an app tell a CoffeeShop server from any other website.
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { safeDbError } from "./logger";
import { API_VERSION } from "../shared/constants";
import {
  serverSettings,
  serverIdentitySchema,
  type PublicJoinPolicy,
  type ServerIdentity,
  type ServerInfo,
} from "../shared/schema";
import { getJoinPolicy, toPublicJoinPolicy } from "./joinPolicy";
import { getPushProjectId } from "./notificationService";
import { isAttestationConfigured } from "./attestation";
import { VOICE_NOTES_AVAILABLE } from "./entitlements";

const IDENTITY_KEY = "identity";

export const EMPTY_IDENTITY: ServerIdentity = { name: null, operatorName: null, operatorContact: null };

const LINKS = { terms: "/TOS.md", privacy: "/PRIVACY.md", childSafety: "/CHILD-SAFETY.md" } as const;

/** Stored identity; all-null when no row exists or the row cannot be read. It is
 *  display text only, so an unreadable row falls back instead of failing. */
export async function getServerIdentity(): Promise<ServerIdentity> {
  const [row] = await db
    .select({ value: serverSettings.value })
    .from(serverSettings)
    .where(eq(serverSettings.key, IDENTITY_KEY))
    .limit(1);
  if (!row) return EMPTY_IDENTITY;
  const parsed = serverIdentitySchema.safeParse(row.value);
  if (!parsed.success) {
    console.error("Stored server identity is invalid; showing the host name until an admin saves it again");
    return EMPTY_IDENTITY;
  }
  return parsed.data;
}

/** Validate and store. Throws ZodError on invalid input. */
export async function setServerIdentity(input: unknown, adminUserId: string | null): Promise<ServerIdentity> {
  const identity = serverIdentitySchema.parse(input);
  const now = new Date();
  await db
    .insert(serverSettings)
    .values({ key: IDENTITY_KEY, value: identity, updatedAt: now, updatedBy: adminUserId })
    .onConflictDoUpdate({
      target: serverSettings.key,
      set: { value: identity, updatedAt: now, updatedBy: adminUserId },
    });
  return identity;
}

/** The whole response, from plain inputs. Pure, so the shape is unit-testable. */
export function buildServerInfo(input: {
  host: string;
  identity: ServerIdentity;
  join: PublicJoinPolicy;
  pushProjectId: string | null;
  beanEarning: boolean;
  voiceNotes: boolean;
}): ServerInfo {
  return {
    software: "coffeeshop",
    apiVersion: API_VERSION,
    name: input.identity.name ?? input.host,
    operator: { name: input.identity.operatorName, contact: input.identity.operatorContact },
    join: input.join,
    features: {
      pushProjectId: input.pushProjectId,
      beanEarning: input.beanEarning,
      voiceNotes: input.voiceNotes,
    },
    links: { ...LINKS },
  };
}

/** Public: no session, no CSRF. Cacheable for five minutes. */
export function registerServerInfoRoutes(app: Express): void {
  app.get("/api/server-info", async (req, res) => {
    try {
      const [identity, policy] = await Promise.all([getServerIdentity(), getJoinPolicy()]);
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json(
        buildServerInfo({
          host: req.hostname,
          identity,
          join: toPublicJoinPolicy(policy),
          pushProjectId: getPushProjectId(),
          beanEarning: isAttestationConfigured(),
          voiceNotes: VOICE_NOTES_AVAILABLE,
        }),
      );
    } catch (error) {
      console.error("Server info error:", safeDbError(error));
      res.status(500).json({ message: "Failed to load server info" });
    }
  });
}
