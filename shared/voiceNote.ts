// shared/voiceNote.ts
// Shared contract for P2P voice notes. Imported by both client and server so the
// WS signal names + marker shape never drift. No audio ever flows through these
// types — only SDP/ICE for signaling and the persisted outcome marker.

export const VOICE_NOTE_MESSAGE_TYPE = "voice-note" as const; // fits varchar(10) exactly

export const VOICE_NOTE_OUTCOMES = ["accepted", "declined", "missed"] as const;
export type VoiceNoteOutcome = (typeof VOICE_NOTE_OUTCOMES)[number];

// All signaling messages share this prefix so the server can route them with a
// single `type.startsWith("voiceNote")` check (mirrors the duel ws pattern).
export const VOICE_NOTE_WS = {
  OFFER: "voiceNoteOffer",
  ANSWER: "voiceNoteAnswer",
  REJECT: "voiceNoteReject",
  CANCEL: "voiceNoteCancel",
  ICE: "voiceNoteIce",
  UNAVAILABLE: "voiceNoteUnavailable",
  RESOLVE: "voiceNoteResolve",
} as const;

export type VoiceNoteWsType = (typeof VOICE_NOTE_WS)[keyof typeof VOICE_NOTE_WS];

export function isVoiceNoteWsType(t: unknown): t is VoiceNoteWsType {
  return typeof t === "string" && t.startsWith("voiceNote");
}

// Signaling payloads (the `toUserId` is always the *other* peer).
export interface VoiceNoteOfferMsg {
  type: typeof VOICE_NOTE_WS.OFFER;
  toUserId: string;
  offerId: string;        // client-generated uuid; makes the marker write idempotent
  durationSec: number;    // 1..30
  sdp: string;
}
export interface VoiceNoteAnswerMsg {
  type: typeof VOICE_NOTE_WS.ANSWER;
  toUserId: string;
  offerId: string;
  sdp: string;
}
export interface VoiceNoteRejectMsg {
  type: typeof VOICE_NOTE_WS.REJECT;
  toUserId: string;
  offerId: string;
}
export interface VoiceNoteCancelMsg {
  type: typeof VOICE_NOTE_WS.CANCEL;
  toUserId: string;
  offerId: string;
}
export interface VoiceNoteIceMsg {
  type: typeof VOICE_NOTE_WS.ICE;
  toUserId: string;
  offerId: string;
  candidate: unknown; // RTCIceCandidateInit, opaque to the server
}
export interface VoiceNoteUnavailableMsg {
  type: typeof VOICE_NOTE_WS.UNAVAILABLE;
  toUserId: string;
  offerId: string;
  reason: "offline" | "busy";
}
export interface VoiceNoteResolveMsg {
  type: typeof VOICE_NOTE_WS.RESOLVE;
  offerId: string;
  outcome: "accepted" | "missed";
}
