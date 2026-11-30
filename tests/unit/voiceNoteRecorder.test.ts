// tests/unit/voiceNoteRecorder.test.ts
import { describe, it, expect, vi } from "vitest";
import { createRecorder, RecorderError } from "@/lib/voiceNote/recorder";

// Minimal fakes for the browser APIs (node has neither).
class FakeMediaRecorder {
  ondataavailable: ((e: any) => void) | null = null;
  onstop: (() => void) | null = null;
  state = "inactive";
  constructor(public stream: any, public opts: any) {}
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio"], { type: "audio/webm" }) });
    this.onstop?.();
  }
}

// Variant whose stop() fires onstop WITHOUT any ondataavailable data.
class FakeMediaRecorderNoData {
  ondataavailable: ((e: any) => void) | null = null;
  onstop: (() => void) | null = null;
  state = "inactive";
  constructor(public stream: any, public opts: any) {}
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    // No ondataavailable call — simulates a recording that captured nothing.
    this.onstop?.();
  }
}

function makeDeps(getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] })) {
  return {
    getUserMedia,
    MediaRecorderImpl: FakeMediaRecorder as any,
    now: (() => { let t = 0; return () => (t += 8000); })(), // each call advances 8s
  };
}

describe("createRecorder", () => {
  it("records and returns a blob + duration", async () => {
    const rec = createRecorder(makeDeps());
    await rec.start();
    const result = await rec.stop();
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.durationSec).toBe(8);
    expect(result.mimeType).toBe("audio/webm");
  });

  it("throws RecorderError when mic permission is denied", async () => {
    const denied = vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const rec = createRecorder(makeDeps(denied));
    await expect(rec.start()).rejects.toMatchObject({ name: "RecorderError", code: "permission" });
  });

  it("clamps a too-short recording to a rejected duration", async () => {
    const deps = makeDeps();
    deps.now = (() => { let t = 0; return () => (t += 300); })(); // 0.3s
    const rec = createRecorder(deps);
    await rec.start();
    await expect(rec.stop()).rejects.toMatchObject({ code: "too-short" });
  });

  it("rejects with no-data when no audio chunks are captured", async () => {
    const deps = {
      getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }),
      MediaRecorderImpl: FakeMediaRecorderNoData as any,
      now: (() => { let t = 0; return () => (t += 8000); })(), // 8s so duration is fine
    };
    const rec = createRecorder(deps);
    await rec.start();
    await expect(rec.stop()).rejects.toMatchObject({ code: "no-data" });
  });
});
