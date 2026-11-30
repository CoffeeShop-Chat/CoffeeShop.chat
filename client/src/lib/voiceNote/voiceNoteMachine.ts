// client/src/lib/voiceNote/voiceNoteMachine.ts
// Pure reducers for the voice-note handshake. The hook performs side effects on
// each transition; these functions only compute the next state, so they unit-test
// in node with zero browser/React deps.

export type SenderStatus =
  | "idle" | "recording" | "offering" | "connecting"
  | "sent" | "declined" | "unavailable" | "failed" | "cancelled";

export interface SenderState {
  status: SenderStatus;
  durationSec: number | null;
}

export type SenderEvent =
  | { type: "START_RECORDING" }
  | { type: "RECORDED"; durationSec: number }
  | { type: "ACCEPTED" }
  | { type: "REJECTED" }
  | { type: "UNAVAILABLE" }
  | { type: "COMPLETE" }
  | { type: "TIMEOUT" }
  | { type: "FAIL" }
  | { type: "CANCEL" }
  | { type: "RESET" };

export const initialSender = (): SenderState => ({ status: "idle", durationSec: null });

export function senderReducer(s: SenderState, e: SenderEvent): SenderState {
  switch (e.type) {
    case "START_RECORDING":
      return s.status === "idle" ? { ...s, status: "recording" } : s;
    case "RECORDED":
      return s.status === "recording" ? { ...s, status: "offering", durationSec: e.durationSec } : s;
    case "ACCEPTED":
      return s.status === "offering" ? { ...s, status: "connecting" } : s;
    case "COMPLETE":
      return s.status === "connecting" ? { ...s, status: "sent" } : s;
    case "REJECTED":
      return s.status === "offering" ? { ...s, status: "declined" } : s;
    case "UNAVAILABLE":
      return s.status === "offering" ? { ...s, status: "unavailable" } : s;
    case "TIMEOUT":
      return s.status === "offering" || s.status === "connecting" ? { ...s, status: "failed" } : s;
    case "FAIL":
      return s.status === "connecting" || s.status === "offering" ? { ...s, status: "failed" } : s;
    case "CANCEL":
      return s.status === "recording" || s.status === "offering" ? { ...s, status: "cancelled" } : s;
    case "RESET":
      return initialSender();
    default:
      return s;
  }
}

export type ReceiverStatus = "idle" | "incoming" | "connecting" | "playing" | "played" | "declined";

export interface ReceiverState {
  status: ReceiverStatus;
  offerId: string | null;
  fromUserId: string | null;
  durationSec: number | null;
}

export type ReceiverEvent =
  | { type: "OFFER"; fromUserId: string; offerId: string; durationSec: number }
  | { type: "ACCEPT" }
  | { type: "DECLINE" }
  | { type: "BLOB" }
  | { type: "PLAYED" }
  | { type: "CANCELLED" }
  | { type: "FAIL" }
  | { type: "TIMEOUT" }
  | { type: "RESET" };

export const initialReceiver = (): ReceiverState => ({ status: "idle", offerId: null, fromUserId: null, durationSec: null });

export function receiverReducer(r: ReceiverState, e: ReceiverEvent): ReceiverState {
  switch (e.type) {
    case "OFFER":
      // One offer at a time: ignore a new offer unless idle/terminal.
      return r.status === "idle" || r.status === "played" || r.status === "declined"
        ? { status: "incoming", offerId: e.offerId, fromUserId: e.fromUserId, durationSec: e.durationSec }
        : r;
    case "ACCEPT":
      return r.status === "incoming" ? { ...r, status: "connecting" } : r;
    case "BLOB":
      return r.status === "connecting" ? { ...r, status: "playing" } : r;
    case "PLAYED":
      return r.status === "playing" ? { ...r, status: "played" } : r;
    case "DECLINE":
      return r.status === "incoming" ? { ...r, status: "declined" } : r;
    case "CANCELLED":
      return r.status === "incoming" ? initialReceiver() : r;
    case "FAIL":
    case "TIMEOUT":
      return r.status === "connecting" || r.status === "incoming" ? initialReceiver() : r;
    case "RESET":
      return initialReceiver();
    default:
      return r;
  }
}
