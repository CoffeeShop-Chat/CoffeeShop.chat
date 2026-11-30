// client/src/lib/voiceNote/recorder.ts
// MediaRecorder wrapper. Captures a 1..30s voice note. All browser deps are
// injectable so it unit-tests in node. One job: produce { blob, durationSec }.

export const MIN_DURATION_SEC = 1;
export const MAX_DURATION_SEC = 30;

export class RecorderError extends Error {
  constructor(public code: "permission" | "too-short" | "unsupported" | "no-data", message: string) {
    super(message);
    this.name = "RecorderError";
  }
}

export interface RecorderDeps {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  MediaRecorderImpl: typeof MediaRecorder;
  now: () => number;
}

export interface RecordingResult {
  blob: Blob;
  durationSec: number;
  mimeType: string;
}

const defaultDeps = (): RecorderDeps => ({
  getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
  MediaRecorderImpl: MediaRecorder,
  now: () => Date.now(),
});

export function createRecorder(deps: RecorderDeps = defaultDeps()) {
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let chunks: Blob[] = [];
  let startedAt = 0;

  async function start(): Promise<void> {
    try {
      stream = await deps.getUserMedia({ audio: true });
    } catch (err) {
      throw new RecorderError("permission", "Microphone access is required for voice notes.");
    }
    chunks = [];
    try {
      recorder = new deps.MediaRecorderImpl(stream);
      recorder.ondataavailable = (e: BlobEvent) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      startedAt = deps.now();
      recorder.start();
    } catch (err) {
      stream?.getTracks().forEach((t) => t.stop());
      throw err;
    }
  }

  function stop(): Promise<RecordingResult> {
    return new Promise((resolve, reject) => {
      if (!recorder) return reject(new RecorderError("no-data", "Recorder was not started."));
      recorder.onstop = () => {
        stream?.getTracks().forEach((t) => t.stop());
        const durationSec = Math.floor((deps.now() - startedAt) / 1000);
        if (chunks.length === 0) return reject(new RecorderError("no-data", "No audio captured."));
        if (durationSec < MIN_DURATION_SEC) return reject(new RecorderError("too-short", "Hold to record a little longer."));
        const mimeType = chunks[0].type || "audio/webm";
        const clampedDuration = Math.min(durationSec, MAX_DURATION_SEC);
        resolve({ blob: new Blob(chunks, { type: mimeType }), durationSec: clampedDuration, mimeType });
      };
      recorder.stop();
    });
  }

  function cancel(): void {
    try { if (recorder?.state === "recording") recorder.stop(); } catch { /* ignore */ }
    stream?.getTracks().forEach((t) => t.stop());
    chunks = [];
  }

  return { start, stop, cancel };
}
