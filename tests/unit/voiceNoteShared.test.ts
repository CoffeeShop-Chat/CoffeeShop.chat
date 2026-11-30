// tests/unit/voiceNoteShared.test.ts
import { describe, it, expect } from "vitest";
import {
  VOICE_NOTE_MESSAGE_TYPE,
  VOICE_NOTE_OUTCOMES,
  VOICE_NOTE_WS,
  isVoiceNoteWsType,
} from "@shared/voiceNote";

describe("voiceNote shared", () => {
  it("message type fits the messages.message_type varchar(10) column", () => {
    expect(VOICE_NOTE_MESSAGE_TYPE).toBe("voice-note");
    expect(VOICE_NOTE_MESSAGE_TYPE.length).toBeLessThanOrEqual(10);
  });

  it("enumerates the three outcomes", () => {
    expect(VOICE_NOTE_OUTCOMES).toEqual(["accepted", "declined", "missed"]);
  });

  it("recognizes its own ws types and rejects others", () => {
    expect(isVoiceNoteWsType(VOICE_NOTE_WS.OFFER)).toBe(true);
    expect(isVoiceNoteWsType("sendMessage")).toBe(false);
    expect(isVoiceNoteWsType(undefined)).toBe(false);
  });
});
