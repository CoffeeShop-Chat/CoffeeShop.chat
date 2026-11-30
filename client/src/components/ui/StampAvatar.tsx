import { avatarFor, PATTERN_IMAGE, type AvatarPattern } from "@/lib/avatar";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: "w-8 h-8 rounded-lg text-[15px]",
  base: "w-11 h-11 rounded-[10px] text-xl",
  lg: "w-20 h-20 rounded-2xl text-4xl",
} as const;

interface StampAvatarProps {
  /** Handle/id used to derive a stable color + pattern + glyph. */
  seed: string;
  size?: keyof typeof SIZES;
  /** Override the generated pattern (e.g. bots). */
  pattern?: AvatarPattern;
  /** Override the generated background color. */
  color?: string;
  online?: boolean;
  className?: string;
}

/** Deterministic generative avatar tile (handoff D9). */
export function StampAvatar({ seed, size = "base", pattern, color, online, className }: StampAvatarProps) {
  const spec = avatarFor(seed);
  const pat = pattern ?? spec.pattern;
  const bg = color ?? spec.color;

  return (
    <span
      className={cn(
        "relative inline-flex flex-none items-center justify-center overflow-hidden font-display text-[#FFF7EE]",
        "shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)]",
        SIZES[size],
        className,
      )}
      style={{ backgroundColor: bg, backgroundImage: PATTERN_IMAGE[pat] }}
      aria-hidden="true"
    >
      <span className="relative z-[1] leading-none">{spec.glyph}</span>
      {online && (
        <i className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full bg-success ring-2 ring-background" />
      )}
    </span>
  );
}
