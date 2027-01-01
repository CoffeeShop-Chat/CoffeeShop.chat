/**
 * What a message to TriviaBot or SupportBot asks for. Pure, so the words people
 * really type can be tested without a socket or a database.
 */

// ---- SupportBot ----

export type SupportCommand =
  | { kind: "help" | "faq" | "howToReport" | "thanks" }
  | { kind: "topic"; category: string }
  | { kind: "bug" | "feature"; description: string }
  | { kind: "question" };

/** The topics the "faq" message invites people to type. */
export const FAQ_TOPICS = ["account", "features", "safety", "privacy", "technical", "general"] as const;

// "report a bug", "bug report" and the like are clear without a colon; a bare
// "bug" or "feature" needs one, or "bug" in a question would file a report.
const BUG = /^(?:(?:report\s+(?:a\s+|the\s+)?bug|bug\s+report)\b\s*[:;,.\-–—]?|bug\s*[:\-–—])\s*(.*)$/is;
const FEATURE = /^(?:(?:(?:request|suggest)\s+(?:a\s+)?(?:new\s+)?feature|feature\s+request)\b\s*[:;,.\-–—]?|feature\s*[:\-–—])\s*(.*)$/is;

export function parseSupportCommand(text: string): SupportCommand {
  const message = text.trim();
  const plain = message.toLowerCase().replace(/[\s!.।]+$/, "");
  if (plain === "help" || message === "?" || /^(?:hi|hello|hey|salam|start|assalamu alaikum|হাই|হ্যালো|সালাম|আসসালামু আলাইকুম|সাহায্য)$/.test(plain)) return { kind: "help" };
  if (plain === "faq" || plain === "faqs") return { kind: "faq" };
  if (/^(?:thanks|thank you|thx|ok|okay|great|bye|dhonnobad|ধন্যবাদ)$/.test(plain)) return { kind: "thanks" };
  if ((FAQ_TOPICS as readonly string[]).includes(plain)) return { kind: "topic", category: plain };
  const bug = BUG.exec(message);
  if (bug) return { kind: "bug", description: bug[1].trim() };
  const feature = FEATURE.exec(message);
  if (feature) return { kind: "feature", description: feature[1].trim() };
  if (/\breport(?:ing)?\b.{0,20}\bbugs?\b/i.test(message)) return { kind: "howToReport" };
  return { kind: "question" };
}

// ---- TriviaBot, while a question is open ----

const ALREADY_PLAYING = /^(?:start|yes|play(?:\s+\S.*)?)$/;

/**
 * "restart", "play" and so on typed during a game. They were marked as wrong
 * answers. A message that is one of the offered answers is always an answer.
 */
export function midGameCommand(text: string, options: readonly string[]): "restart" | "play" | null {
  const message = text.toLowerCase().trim();
  if (options.some(option => option.toLowerCase().trim() === message)) return null;
  if (message === "restart" || message === "new game") return "restart";
  return ALREADY_PLAYING.test(message) ? "play" : null;
}
