// client/src/components/chat/voiceNote/VoiceNoteMarker.tsx
// Renders a persisted voice-note outcome marker (no audio). Placeholder visuals
// pending Claude Design.

import { Mic } from "lucide-react";
import type { VoiceNoteOutcome } from "@shared/voiceNote";

const TEXT: Record<VoiceNoteOutcome, string> = {
  accepted: "Voice note", declined: "Voice note · declined", missed: "Voice note · missed",
};

export function VoiceNoteMarker({ outcome, durationSec }: { outcome: VoiceNoteOutcome; durationSec: number | null }) {
  const muted = outcome !== "accepted";
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs ${muted ? "text-muted-foreground" : "text-foreground"}`}>
      <Mic className="h-3.5 w-3.5" />
      {TEXT[outcome]}{outcome === "accepted" && durationSec ? ` · ${durationSec}s` : ""}
    </span>
  );
}
