import { useEffect, useState } from "react";
import { fetchSignupFull } from "@/lib/signupHold";

/**
 * Whether the server is currently full, for the early notice on the sign-up
 * steps. Checks at once and then every `intervalMs`, only while the tab is
 * visible. A failed check reads as "not full", so the notice never appears
 * because of a network error.
 */
export function useSignupFull(intervalMs = 30_000): boolean {
  const [full, setFull] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      void fetchSignupFull().then((value) => {
        if (alive) setFull(value);
      });
    };
    check();
    const timer = window.setInterval(check, intervalMs);
    document.addEventListener("visibilitychange", check);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [intervalMs]);

  return full;
}
