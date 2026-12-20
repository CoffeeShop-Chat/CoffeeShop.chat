import { and, desc, eq, gt, lt, sql } from "drizzle-orm";
import { chatDismissals, closedInboxes, messages, type Message } from "@shared/schema";
import { db } from "./db";
import { contactPausedQuery } from "./safetyReview";
import { chatSignal, checkInKind } from "./contentFlagger";

export async function getDmPrivacy(userId: string) {
  const [closed] = await db.select().from(closedInboxes).where(eq(closedInboxes.userId, userId));
  return { allowNewDms: !closed };
}

export async function setDmPrivacy(userId: string, allowNewDms: boolean) {
  if (allowNewDms) await db.delete(closedInboxes).where(eq(closedInboxes.userId, userId));
  else await db.insert(closedInboxes).values({ userId }).onConflictDoNothing();
  return { allowNewDms };
}

// Always consult current database state, even on long-lived sockets. Existence
// checks use the directional message index. A profile view, a friendship, or
// repeated one-way messages by the sender cannot unlock someone else's inbox.
export async function dmRefusal(sender: string, recipient: string) {
  const { rows: [state] } = await db.execute<{
    held: boolean; blocked: boolean; closed: boolean; paused: boolean; replied: boolean; sent: boolean;
  }>(sql`
    SELECT
      ${contactPausedQuery(recipient)} AS held,
      EXISTS(SELECT FROM ignored_users WHERE (user_id = ${recipient} AND ignored_user_id = ${sender})
        OR (user_id = ${sender} AND ignored_user_id = ${recipient})) AS blocked,
      EXISTS(SELECT FROM closed_inboxes WHERE user_id = ${recipient}) AS closed,
      EXISTS(SELECT FROM server_settings WHERE key = 'pause_conversations'
        AND jsonb_typeof(value) = 'string' AND value #>> '{}' > ${new Date().toISOString()}) AS paused,
      EXISTS(SELECT FROM messages WHERE sender_id = ${recipient} AND receiver_id = ${sender}) AS replied,
      EXISTS(SELECT FROM messages WHERE sender_id = ${sender} AND receiver_id = ${recipient}) AS sent
  `);
  if (state.held && state.replied && !state.blocked) {
    return { status: 403, message: "Conversation paused. Please do not try to contact this person elsewhere." };
  }
  if (state.held || state.blocked) return { status: 403, message: "Unable to send message to this user" };
  if (state.closed && !state.replied) return { status: 403, message: "this user doesn't accept direct message" };
  if (state.paused && !state.replied && !state.sent) {
    return { status: 503, message: "New conversations are temporarily paused. Please try again later." };
  }
}

const DAY = 86_400_000;

// Recipient-only response metadata. Never mutate the stored message, sender
// acknowledgement or push payload. One card per chat, with threats preferred.
export async function recipientMessages(items: Message[], recipientId: string, senderId: string) {
  const now = Date.now();
  const candidates = [];
  for (const item of items) {
    if (item.senderId !== senderId || item.receiverId !== recipientId || item.messageType !== "text"
      || !item.createdAt || item.createdAt.getTime() < now - DAY) continue;
    const kind = chatSignal(item.content);
    if (kind) candidates.push({ item, kind });
  }
  if (!candidates.length) return items;
  try {
    const [row] = await db.select().from(chatDismissals).where(and(
      eq(chatDismissals.recipientId, recipientId), eq(chatDismissals.senderId, senderId),
    ));
    const cutoff = row?.throughAt.getTime() ?? 0;
    const recent = candidates.reverse().filter(({ item }) => item.createdAt!.getTime() > cutoff);
    const prompt = recent.find(c => c.kind === "threat") ?? recent[0];
    if (!prompt) return items;
    const muted = !!row && now - row.dismissedAt.getTime() < 7 * DAY;
    let previous: string | undefined;
    if (muted && prompt.kind === "language") {
      // The socket carries one message, while history carries a page. Use
      // the same prior recipient turn for both, scoped to this pair only.
      const at = prompt.item.createdAt!;
      const since = new Date(Math.max(row.dismissedAt.getTime(), at.getTime() - 3600_000));
      const [turn] = await db.select({content:messages.content}).from(messages).where(and(
        eq(messages.senderId,recipientId), eq(messages.receiverId,senderId),
        gt(messages.createdAt,since), lt(messages.createdAt,at),
      )).orderBy(desc(messages.createdAt),desc(messages.id)).limit(1);
      previous = turn?.content;
    }
    const safetyPrompt = checkInKind(prompt.kind, muted, previous);
    if (!safetyPrompt) return items;
    return items.map(m => m.id === prompt.item.id ? { ...m, safetyPrompt } : m);
  } catch {
    // A check-in failure after a successful write must not cause duplicate sends.
    console.warn("[chat] Could not load check-in preference");
    return items;
  }
}

export async function dismissPrompt(recipientId: string, messageId: string) {
  const [item] = await db.select().from(messages).where(and(
    eq(messages.id, messageId), eq(messages.receiverId, recipientId),
  ));
  if (!item || item.messageType !== "text" || !item.createdAt ||
    item.createdAt.getTime() < Date.now() - DAY || !chatSignal(item.content)) return false;
  // Time the mute from the choice. Only dismiss threats up to the message
  // the recipient actually saw, even if another arrived while they decided.
  await db.insert(chatDismissals).values({
    recipientId, senderId: item.senderId, dismissedAt: new Date(), throughAt: item.createdAt,
  })
    .onConflictDoUpdate({
      target: [chatDismissals.recipientId, chatDismissals.senderId],
      set: { dismissedAt: sql`excluded.dismissed_at`, throughAt: sql`excluded.through_at` },
      setWhere: sql`${chatDismissals.throughAt} < excluded.through_at`,
    });
  return true;
}
