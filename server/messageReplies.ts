import { and, eq, inArray, or } from "drizzle-orm";
import { messages, type MessageReplyPreview } from "@shared/schema";
import { db } from "./db";
import { replyPreview, replyTargetId } from "./messageReplyPreview";

/**
 * Replying to one particular message.
 *
 * A reply stores only the id of the message it answers. The quoted words are
 * built here from the stored original every time a message leaves the server,
 * so a client can never attribute words to someone who did not write them, and
 * only a message from the same two people can be quoted.
 */

/**
 * The reply target a new message may keep: the named message, if it exists and
 * belongs to the conversation between these two people. Anything else gives
 * null, and the message is sent as an ordinary one.
 */
export async function resolveReplyTarget(senderId: string, receiverId: string, raw: unknown): Promise<string | null> {
  const id = replyTargetId(raw);
  if (!id) return null;
  const [found] = await db.select({ id: messages.id }).from(messages).where(and(
    eq(messages.id, id),
    or(
      and(eq(messages.senderId, senderId), eq(messages.receiverId, receiverId)),
      and(eq(messages.senderId, receiverId), eq(messages.receiverId, senderId)),
    ),
  ));
  return found?.id ?? null;
}

type Replyable = { senderId: string; receiverId: string; replyToId?: string | null };

/** Adds `replyTo` (the quote, or null) to each message. One query for the lot. */
export async function withReplyPreviews<T extends Replyable>(
  items: T[],
): Promise<Array<T & { replyTo: MessageReplyPreview | null }>> {
  const ids = Array.from(new Set(items.map(item => item.replyToId).filter((id): id is string => !!id)));
  const originals = ids.length === 0 ? [] : await db.select({
    id: messages.id,
    senderId: messages.senderId,
    receiverId: messages.receiverId,
    content: messages.content,
    messageType: messages.messageType,
  }).from(messages).where(inArray(messages.id, ids));
  const byId = new Map(originals.map(original => [original.id, original]));

  return items.map(item => {
    const original = item.replyToId ? byId.get(item.replyToId) : undefined;
    // Checked on send as well; a quote never crosses into another conversation.
    const samePair = !!original && (
      (original.senderId === item.senderId && original.receiverId === item.receiverId) ||
      (original.senderId === item.receiverId && original.receiverId === item.senderId)
    );
    return { ...item, replyTo: original && samePair ? replyPreview(original) : null };
  });
}
