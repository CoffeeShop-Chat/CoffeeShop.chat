import { StampAvatar as SharedStampAvatar } from "@/components/ui/StampAvatar";
import { botAvatar, type AvatarPattern } from "@/lib/avatar";

/** DuelBot's fixed tile (espresso), as before; it has no generated avatar. */
export const DUELBOT_COLOR = "#2B221A";

/**
 * Props for the app-wide StampAvatar, so a person looks the same on the Duels
 * page as everywhere else (the page used to tint by its own hash; 2026-12-17).
 */
export function duelAvatarProps(
  name: string,
  isBot: boolean,
): { seed: string; pattern?: AvatarPattern; color?: string } {
  const seed = name ?? "";
  const fixed = botAvatar(seed);
  if (fixed) return { seed, pattern: fixed.pattern, color: fixed.color };
  if (isBot) return { seed, color: DUELBOT_COLOR };
  return { seed };
}

export function StampAvatar({
  name,
  isBot = false,
  size = "base",
  className,
}: {
  name: string;
  isBot?: boolean;
  size?: "sm" | "base" | "lg";
  className?: string;
}) {
  return <SharedStampAvatar {...duelAvatarProps(name, isBot)} size={size} className={className} />;
}
