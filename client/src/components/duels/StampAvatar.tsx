import React from "react";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: "w-8 h-8 text-base",
  base: "w-11 h-11 text-lg",
  lg: "w-20 h-20 text-4xl",
} as const;

// Deterministic warm-paper tint per name so tiles look generated, never random.
const TINTS = [
  "bg-secondary text-secondary-foreground",
  "bg-primary text-primary-foreground",
  "bg-crema-deep text-primary-foreground",
  "bg-success text-primary-foreground",
  "bg-warn text-primary-foreground",
] as const;

function tintFor(seed: string, isBot: boolean): string {
  if (isBot) return "bg-secondary text-secondary-foreground";
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TINTS[h % TINTS.length];
}

export function StampAvatar({
  name,
  isBot = false,
  size = "base",
  className,
}: {
  name: string;
  isBot?: boolean;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const glyph = (name?.trim()?.[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        "shrink-0 inline-flex items-center justify-center rounded-[10px] font-display leading-none",
        SIZES[size],
        tintFor(name ?? "", isBot),
        className,
      )}
    >
      {glyph}
    </span>
  );
}
