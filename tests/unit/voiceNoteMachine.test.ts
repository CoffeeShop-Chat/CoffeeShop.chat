// tests/unit/voiceNoteMachine.test.ts
import { describe, it, expect } from "vitest";
import { senderReducer, receiverReducer, initialSender, initialReceiver } from "@/lib/voiceNote/voiceNoteMachine";

describe("senderReducer", () => {
  it("walks the happy path idle→recording→offering→connecting→sent", () => {
    let s = initialSender();
    s = senderReducer(s, { type: "START_RECORDING" });
    expect(s.status).toBe("recording");
    s = senderReducer(s, { type: "RECORDED", durationSec: 8 });
    expect(s.status).toBe("offering");
    s = senderReducer(s, { type: "ACCEPTED" });
    expect(s.status).toBe("connecting");
    s = senderReducer(s, { type: "COMPLETE" });
    expect(s.status).toBe("sent");
  });

  it("goes to declined on REJECTED and unavailable on UNAVAILABLE", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    s = senderReducer(s, { type: "RECORDED", durationSec: 5 });
    expect(senderReducer(s, { type: "REJECTED" }).status).toBe("declined");
    expect(senderReducer(s, { type: "UNAVAILABLE" }).status).toBe("unavailable");
  });

  it("TIMEOUT while offering → failed (missed)", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    s = senderReducer(s, { type: "RECORDED", durationSec: 5 });
    expect(senderReducer(s, { type: "TIMEOUT" }).status).toBe("failed");
  });

  it("CANCEL from recording/offering → cancelled", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    expect(senderReducer(s, { type: "CANCEL" }).status).toBe("cancelled");
  });

  it("FAIL from connecting → failed", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    s = senderReducer(s, { type: "RECORDED", durationSec: 8 });
    s = senderReducer(s, { type: "ACCEPTED" });
    expect(senderReducer(s, { type: "FAIL" }).status).toBe("failed");
  });

  it("TIMEOUT from connecting → failed", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    s = senderReducer(s, { type: "RECORDED", durationSec: 8 });
    s = senderReducer(s, { type: "ACCEPTED" });
    expect(senderReducer(s, { type: "TIMEOUT" }).status).toBe("failed");
  });

  it("CANCEL from offering → cancelled", () => {
    let s = senderReducer(initialSender(), { type: "START_RECORDING" });
    s = senderReducer(s, { type: "RECORDED", durationSec: 5 });
    expect(senderReducer(s, { type: "CANCEL" }).status).toBe("cancelled");
  });
});

describe("receiverReducer", () => {
  it("walks incoming→connecting→playing→played", () => {
    let r = receiverReducer(initialReceiver(), { type: "OFFER", fromUserId: "a", offerId: "o", durationSec: 8 });
    expect(r.status).toBe("incoming");
    r = receiverReducer(r, { type: "ACCEPT" });
    expect(r.status).toBe("connecting");
    r = receiverReducer(r, { type: "BLOB" });
    expect(r.status).toBe("playing");
    r = receiverReducer(r, { type: "PLAYED" });
    expect(r.status).toBe("played");
  });

  it("DECLINE → declined; CANCELLED → idle", () => {
    const r = receiverReducer(initialReceiver(), { type: "OFFER", fromUserId: "a", offerId: "o", durationSec: 8 });
    expect(receiverReducer(r, { type: "DECLINE" }).status).toBe("declined");
    expect(receiverReducer(r, { type: "CANCELLED" }).status).toBe("idle");
  });
});
