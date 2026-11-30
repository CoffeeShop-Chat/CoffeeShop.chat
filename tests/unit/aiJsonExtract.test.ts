import { describe, it, expect } from "vitest";
import { extractJsonArray } from "../../server/ai/jsonExtract";

describe("extractJsonArray", () => {
  it("extracts a clean array", () => { expect(extractJsonArray('[{"a":1}]')).toEqual([{ a: 1 }]); });
  it("ignores leading/trailing chatter", () => { expect(extractJsonArray('Sure!\n[{"q":"x"}]\nDone.')).toEqual([{ q: "x" }]); });
  it("handles a ```json fenced block", () => { expect(extractJsonArray("```json\n[1,2,3]\n```")).toEqual([1, 2, 3]); });
  it("handles nested brackets inside strings/objects", () => {
    expect(extractJsonArray('noise [{"opts":["a","b"],"n":[1,[2]]}] tail')).toEqual([{ opts: ["a","b"], n: [1,[2]] }]);
  });
  it("throws on no array present", () => { expect(() => extractJsonArray("no json here")).toThrow(); });
  it("skips a non-JSON bracket preamble and finds the real array (real Codex output)", () => {
    // `codex exec` stdout has `sandbox: workspace-write [workdir, /tmp, $TMPDIR]` BEFORE
    // the answer — that first '[...]' isn't valid JSON and must be skipped.
    const stdout = [
      "OpenAI Codex v0.135.0",
      "sandbox: workspace-write [workdir, /tmp, $TMPDIR]",
      "codex",
      '[{"q":"smoke","ok":true}]',
      "tokens used 2,248",
    ].join("\n");
    expect(extractJsonArray(stdout)).toEqual([{ q: "smoke", ok: true }]);
  });
});
