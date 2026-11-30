import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

/**
 * Thin app-wide banner shown while the browser reports no network connection.
 * Reads `navigator.onLine` and listens for the `online`/`offline` events — no
 * polling, no context deps. Queries already fail-soft (the cache is kept), so
 * this is purely a heads-up that actions may not save until the connection is
 * back. Ink bar / paper text for high contrast in both themes.
 */
export function OfflineBanner() {
  const [offline, setOffline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine === false,
  );

  useEffect(() => {
    const goOnline = () => setOffline(false);
    const goOffline = () => setOffline(true);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 top-0 z-[60] flex items-center justify-center gap-2 bg-foreground px-4 py-1.5 text-center font-mono text-[10.5px] uppercase tracking-cap text-background"
    >
      <WifiOff className="h-3.5 w-3.5" />
      You're offline · changes may not save
    </div>
  );
}
