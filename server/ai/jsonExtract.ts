// Extract the first top-level JSON array from noisy CLI stdout.
// Robust against non-JSON bracket noise in the output (e.g. Codex's preamble
// line `sandbox: workspace-write [workdir, /tmp, $TMPDIR]`): we scan EVERY '['
// as a candidate start and return the first one whose balanced span parses to
// a JSON array — skipping candidates that aren't valid JSON.
export function extractJsonArray<T = unknown>(stdout: string): T[] {
  const fence = stdout.match(/```(?:json)?\s*([\s\S]*?)```/);
  const haystack = fence ? fence[1] : stdout;

  for (let start = haystack.indexOf("["); start !== -1; start = haystack.indexOf("[", start + 1)) {
    const span = balancedArraySpan(haystack, start);
    if (span === null) continue;
    try {
      const parsed = JSON.parse(span);
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {
      // Not valid JSON (e.g. `[workdir, /tmp, $TMPDIR]`) — try the next '['.
    }
  }
  throw new Error("extractJsonArray: no valid JSON array found in output");
}

/** Returns the substring from `start` ('[') to its balanced ']' (respecting
 *  strings/escapes), or null if brackets never balance. */
function balancedArraySpan(s: string, start: number): string | null {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}
