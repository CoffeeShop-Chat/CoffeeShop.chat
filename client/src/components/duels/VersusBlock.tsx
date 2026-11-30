import React from "react";
import { cn } from "@/lib/utils";
import { StampAvatar } from "./StampAvatar";

type Outcome = "won" | "lost" | "draw" | "pending";

// Head-to-head score line. Winner side gets crema, loser muted; draw leaves both ink.
export function VersusBlock({
  youName,
  youScore,
  oppName,
  oppScore,
  oppIsBot = false,
  outcome,
}: {
  youName: string;
  youScore: number;
  oppName: string;
  oppScore: number;
  oppIsBot?: boolean;
  outcome: Outcome;
}) {
  const youTone =
    outcome === "won" ? "text-primary" : outcome === "lost" ? "text-muted-foreground" : "text-foreground";
  const oppTone =
    outcome === "lost" ? "text-primary" : outcome === "won" ? "text-muted-foreground" : "text-foreground";

  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <div className="flex flex-col items-center gap-1.5 text-center">
        <StampAvatar name={youName} size="sm" />
        <div className={cn("font-display text-5xl leading-none tabular-nums", youTone)}>{youScore}</div>
        <div className="font-mono text-[9px] uppercase tracking-cap text-muted-foreground">you</div>
      </div>
      <div className="font-display text-2xl text-muted-foreground px-1">—</div>
      <div className="flex flex-col items-center gap-1.5 text-center">
        <StampAvatar name={oppName} isBot={oppIsBot} size="sm" />
        <div className={cn("font-display text-5xl leading-none tabular-nums", oppTone)}>{oppScore}</div>
        <div className="font-mono text-[9px] uppercase tracking-cap text-muted-foreground truncate max-w-[7rem]">
          {oppName}
        </div>
      </div>
    </div>
  );
}
