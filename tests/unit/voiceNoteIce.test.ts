import { describe, it, expect } from "vitest";
import { parseIceServers, DEFAULT_STUN } from "../../server/voiceNoteIce";

describe("parseIceServers", () => {
  it("returns the STUN default when unset/empty", () => {
    expect(parseIceServers(undefined)).toEqual([{ urls: DEFAULT_STUN }]);
    expect(parseIceServers("")).toEqual([{ urls: DEFAULT_STUN }]);
  });

  it("parses a valid JSON array of RTCIceServer", () => {
    const raw = JSON.stringify([
      { urls: "stun:stun.example.com:3478" },
      { urls: "turn:turn.example.com:3478", username: "u", credential: "p" },
    ]);
    const out = parseIceServers(raw);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ username: "u", credential: "p" });
  });

  it("falls back to the STUN default on malformed JSON", () => {
    expect(parseIceServers("{not json")).toEqual([{ urls: DEFAULT_STUN }]);
  });
});
