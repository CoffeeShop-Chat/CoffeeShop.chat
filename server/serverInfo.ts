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

/** Where this project's own source is published. */
export const OFFICIAL_SOURCE_URL = "https://github.com/CoffeeShop-Chat/CoffeeShop.chat";

/**
 * Where THIS server's source can be read, from the SOURCE_CODE_URL setting.
 *
 * The code is AGPL: people who use a server over the network are to be offered
 * its source. Unset means the official repository, which is right for an
 * unmodified server; a modified server must set its own address. `none` means
 * the operator publishes no link, and the apps say so. Anything that is not a
 * plain https address is treated as no link: it is shown to visitors and opened
 * in their browser, so a wrong value must never become a guess.
 */
export function sourceCodeUrl(raw: string | undefined = process.env.SOURCE_CODE_URL): string | null {
  const value = (raw ?? "").trim();
  if (!value) return OFFICIAL_SOURCE_URL;
  if (value.toLowerCase() === "none" || value.length > 200) return null;
  try {
    const url = new URL(value);
    const usable = url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".");
    return usable ? value : null;
  } catch {
    return null;
  }
}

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
  sourceUrl: string | null;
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
    links: { ...LINKS, source: input.sourceUrl },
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
          sourceUrl: sourceCodeUrl(),
        }),
      );
    } catch (error) {
      console.error("Server info error:", safeDbError(error));
      res.status(500).json({ message: "Failed to load server info" });
    }
  });
}
