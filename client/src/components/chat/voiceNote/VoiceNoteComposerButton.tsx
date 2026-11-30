// client/src/components/chat/voiceNote/VoiceNoteComposerButton.tsx
// Mic affordance in the chat composer. Tap to record, tap again to send the offer.
// Reflects sender state (offering/connecting/declined/unavailable). Placeholder
// visuals pending Claude Design (Task 12 prompt).

import { useVoiceNote } from "@/hooks/useVoiceNote";
import { Mic, Square, Loader2 } from "lucide-react";

const STATUS_LABEL: Record<string, string> = {
  offering: "Waiting…", connecting: "Connecting…", sent: "Sent",
  declined: "Declined", unavailable: "Unavailable", failed: "Couldn't connect", cancelled: "",
};

export function VoiceNoteComposerButton({ toUserId }: { toUserId: string }) {
  const { state, record, sendNote, cancel } = useVoiceNote(toUserId);
  const recording = state.status === "recording";
  const busy = state.status === "offering" || state.status === "connecting";

  return (
    <div className="flex items-center gap-2">
      {!recording && !busy && (
        <button type="button" aria-label="Record voice note" onClick={() => record()} className="rounded-full p-2 text-muted-foreground hover:text-foreground">
          <Mic className="h-5 w-5" />
        </button>
      )}
      {recording && (
        <button type="button" aria-label="Send voice note" onClick={() => sendNote()} className="rounded-full bg-destructive p-2 text-destructive-foreground">
          <Square className="h-5 w-5" />
        </button>
      )}
      {busy && <Loader2 className="h-5 w-5 animate-spin text-primary" />}
      {STATUS_LABEL[state.status] && <span className="font-mono text-xs text-muted-foreground">{STATUS_LABEL[state.status]}</span>}
      {recording && (
        <button type="button" onClick={cancel} className="font-mono text-xs text-muted-foreground underline">cancel</button>
      )}
    </div>
  );
}
