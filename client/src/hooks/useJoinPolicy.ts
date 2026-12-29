import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicJoinPolicy } from "@shared/schema";
import { loadJoinPolicy } from "@/lib/joinPolicy";

export type JoinPolicyState =
  | { status: "loading" }
  | { status: "ready"; policy: PublicJoinPolicy }
  | { status: "unavailable" };

/** While the "couldn't load" message is up, one quiet try this often (plus up to the jitter)… */
export const JOIN_POLICY_QUIET_RETRY_MS = 15000;
export const JOIN_POLICY_QUIET_JITTER_MS = 5000;
/** …this many times (about five minutes). After that only the button. */
export const JOIN_POLICY_QUIET_RETRIES = 20;

/**
 * The server's joining rule for the sign-up page. "unavailable" means it could
 * not be read; the page then says so and offers another try. The hook never
 * guesses a rule: the server alone decides at sign-up.
 */
export function useJoinPolicy(): { state: JoinPolicyState; retry: () => void } {
  const [state, setState] = useState<JoinPolicyState>({ status: "loading" });
  // Each new value starts one load. quiet = a background try while the message is up.
  const [round, setRound] = useState({ n: 0, quiet: false });
  const quietTries = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A quiet try is a single request, so many waiting tabs stay cheap for the server.
    loadJoinPolicy(round.quiet ? { tries: 1 } : {}).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setState({ status: "ready", policy: result.policy });
        return;
      }
      setState({ status: "unavailable" });
      if (quietTries.current < JOIN_POLICY_QUIET_RETRIES) {
        quietTries.current += 1;
        const delay = JOIN_POLICY_QUIET_RETRY_MS + Math.floor(Math.random() * JOIN_POLICY_QUIET_JITTER_MS);
        timer = setTimeout(() => setRound((r) => ({ n: r.n + 1, quiet: true })), delay);
      }
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [round]);

  // A connection that comes back, or a tab brought back to the front, is a
  // better moment to try than any timer (and still works after the quiet
  // tries have run out).
  const unavailable = state.status === "unavailable";
  useEffect(() => {
    if (!unavailable) return;
    const again = () => setRound((r) => ({ n: r.n + 1, quiet: true }));
    const whenVisible = () => {
      if (document.visibilityState === "visible") again();
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", whenVisible);
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }, [unavailable]);

  const retry = useCallback(() => {
    quietTries.current = 0;
    setState({ status: "loading" });
    setRound((r) => ({ n: r.n + 1, quiet: false }));
  }, []);

  return { state, retry };
}
