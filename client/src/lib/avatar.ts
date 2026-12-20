// Deterministic "stamp" avatars (handoff D9). Same handle → same color, pattern,
// and glyph, so anonymous users get a stable identity with no uploads.

const PATTERNS = ["a", "b", "c", "d", "e", "f"] as const;
export type AvatarPattern = (typeof PATTERNS)[number] | "bot-trivia" | "bot-support";

const PALETTE = [
  "#C8623B", // a — crema
  "#4B5945", // b — pine
  "#2B221A", // c — espresso
  "#C09244", // d — amber
  "#5B6E8A", // e — slate
  "#8C4B6E", // f — plum
];

// FNV-1a 32-bit — dependency-free, stable.
function hash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface StampAvatarSpec {
  pattern: AvatarPattern;
  color: string;
  glyph: string;
}

export function avatarFor(idOrName: string): StampAvatarSpec {
  const h = hash(idOrName || "");
  const pattern = PATTERNS[h % PATTERNS.length];
  const color = PALETTE[(h >>> 8) % PALETTE.length]; // unsigned shift: `>>` went negative for half of all hashes
  const glyph = (idOrName || "").replace(/[^A-Za-z]/g, "").charAt(0).toUpperCase() || "?";
  return { pattern, color, glyph };
}

// Bots get fixed (non-generated) avatars — terracotta TriviaBot, espresso SupportBot.
export function botAvatar(username: string): { pattern: AvatarPattern; color: string } | null {
  if (username === "TriviaBot") return { pattern: "bot-trivia", color: "#C8623B" };
  if (username === "SupportBot") return { pattern: "bot-support", color: "#2B221A" };
  return null;
}

// Pattern overlays (handoff D9). Applied as background-image over the solid color.
export const PATTERN_IMAGE: Record<AvatarPattern, string> = {
  a: "radial-gradient(circle at 30% 30%, #ffffff55 0 28%, transparent 30%), repeating-linear-gradient(45deg, transparent 0 6px, #00000014 6px 7px)",
  b: "radial-gradient(circle at 70% 70%, #ffffff44 0 25%, transparent 28%)",
  c: "repeating-linear-gradient(0deg, transparent 0 5px, #fff7ee20 5px 6px)",
  d: "radial-gradient(circle at 20% 80%, #ffffff55 0 22%, transparent 25%), radial-gradient(circle at 80% 20%, #00000033 0 20%, transparent 22%)",
  e: "linear-gradient(135deg, transparent 47%, #fff7ee40 47% 53%, transparent 53%)",
  f: "radial-gradient(circle at 50% 50%, transparent 22%, #fff7ee2e 22% 24%, transparent 24%)",
  "bot-trivia":
    "radial-gradient(circle at 50% 50%, #fff7ee 0 6%, transparent 7%), repeating-linear-gradient(45deg, transparent 0 4px, #0000001f 4px 5px)",
  "bot-support":
    "radial-gradient(circle at 30% 30%, #E4B96B 0 20%, transparent 22%), radial-gradient(circle at 75% 70%, #C8623B 0 14%, transparent 16%)",
};
