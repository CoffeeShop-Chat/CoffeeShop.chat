import React from "react";
import { cn } from "@/lib/utils";

const R = 26;
const C = 2 * Math.PI * R;

// Circular timer: the arc depletes over the question window and warms from
// crema → warn (≤7s) → danger (≤4s). Semantic tokens only.
export function CountdownRing({ remainingMs, totalMs }: { remainingMs: number; totalMs: number }) {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const frac = Math.max(0, Math.min(1, remainingMs / totalMs));
  const offset = C * (1 - frac);
  const tone =
    seconds <= 4 ? "stroke-destructive" : seconds <= 7 ? "stroke-warn" : "stroke-primary";

  return (
    <div
      role="timer"
      aria-label={`${seconds} seconds left`}
      className="relative grid place-items-center"
      style={{ width: 72, height: 72 }}
    >
      <svg width="72" height="72" viewBox="0 0 60 60" className="-rotate-90">
        <circle className="stroke-border" cx="30" cy="30" r={R} fill="none" strokeWidth="5" />
        <circle
          className={cn("transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none", tone)}
          cx="30"
          cy="30"
          r={R}
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute font-display text-2xl tabular-nums text-foreground">{seconds}</span>
    </div>
  );
}
