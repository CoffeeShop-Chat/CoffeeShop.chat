import { storage } from "./storage";
import { isEmailConfigured, maskEmail, sendPlainEmail } from "./emailService";
import { getServerIdentity } from "./serverInfo";
import { postRemovalEmailText } from "./postRemovalEmailText";

/**
 * Tells an author by email that a moderator removed their post (founder
 * decision 2026-12-27). Only a registered author is told: someone whose
 * account has a linked email that they have verified. An anonymous account has
 * no address, and an unverified one may belong to somebody else.
 *
 * There is deliberately no in-app notice: this is the whole notification.
 * Call it after the removal has been committed. It never throws, so a mail
 * failure cannot undo or block a moderator's decision.
 */

export type PostRemovalNoticeResult = "sent" | "no-verified-email" | "email-off" | "failed";

export interface PostRemovalNoticeDeps {
  emailConfigured: () => boolean;
  getCredential: (userId: string) => Promise<{ email: string; emailVerified?: boolean | null } | undefined>;
  getContact: () => Promise<string | null>;
  send: (to: string, subject: string, text: string) => Promise<boolean>;
  site: () => string;
}

function siteHost(): string {
  try {
    return new URL(process.env.APP_URL || "http://localhost:5000").host;
  } catch {
    return "this server";
  }
}

const liveDeps: PostRemovalNoticeDeps = {
  emailConfigured: isEmailConfigured,
  getCredential: (userId) => storage.getUserCredentialByUserId(userId),
  getContact: async () => (await getServerIdentity()).operatorContact,
  send: sendPlainEmail,
  site: siteHost,
};

export async function notifyPostRemoved(
  input: { userId: string; postedAt: Date | null; reasons?: string[] },
  deps: PostRemovalNoticeDeps = liveDeps,
): Promise<PostRemovalNoticeResult> {
  try {
    if (!deps.emailConfigured()) return "email-off";
    const credential = await deps.getCredential(input.userId);
    if (!credential?.email || credential.emailVerified !== true) return "no-verified-email";
    const contact = await deps.getContact().catch(() => null);
    const { subject, text } = postRemovalEmailText({ postedAt: input.postedAt, reasons: input.reasons, site: deps.site(), contact });
    const sent = await deps.send(credential.email, subject, text);
    if (!sent) console.error(`Post removal email was not sent to ${maskEmail(credential.email)}`);
    return sent ? "sent" : "failed";
  } catch (error) {
    // Never the address, the post or the query: only that it failed.
    console.error("Post removal email failed:", error instanceof Error ? error.name : "unknown error");
    return "failed";
  }
}
