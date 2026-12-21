import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminClock } from "@shared/adminSecurity";
import { apiRequest } from "@/lib/queryClient";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

export type SessionTiming = AdminClock & { started: number };
const warningMs = 120000;

export function AdminIdle({
  timing,
  logout,
}: {
  timing: SessionTiming;
  logout: () => void;
}) {
  const clock = useRef(timing);
  const lastSent = useRef(0);
  const busy = useRef(false);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [hardLimitDismissed, dismissHardLimit] = useState(false);
  const [failed, setFailed] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const remaining = () =>
    clock.current.started + clock.current.remainingMs - Date.now();
  const tick = useCallback(() => {
    const ms = remaining();
    if (ms <= 0) {
      window.dispatchEvent(new Event("admin-session-expired"));
      return;
    }
    setSeconds(ms <= warningMs ? Math.ceil(ms / 1000) : null);
  }, []);
  const sync = useCallback(
    (next: SessionTiming) => {
      if (next.id !== clock.current.id || next.started < clock.current.started)
        return;
      clock.current = next;
      if (remaining() > warningMs) setFailed(false);
      tick();
    },
    [tick]
  );
  useEffect(() => sync(timing), [timing, sync]);

  const interact = useCallback(
    async (explicit: boolean) => {
      const started = Date.now();
      if (remaining() <= 0) return tick();
      if (
        document.hidden ||
        busy.current ||
        clock.current.absolute ||
        (!explicit &&
          (remaining() <= warningMs || started - lastSent.current < 15000))
      )
        return;
      busy.current = true;
      lastSent.current = started;
      try {
        const response = await apiRequest(
          "POST",
          "/api/admin/session/activity",
          { id: clock.current.id }
        );
        const next = { ...(await response.json()).clock, started };
        sync(next);
        channel.current?.postMessage(next);
        setFailed(false);
      } catch {
        if (explicit) setFailed(true);
      } finally {
        busy.current = false;
      }
    },
    [tick, sync]
  );

  useEffect(() => {
    // Only forward trusted gestures. Neither their content nor coordinates leave the page.
    const input = (event: Event) => {
      if (event.isTrusted) void interact(false);
    };
    const events = ["pointerdown", "wheel", "keydown", "touchstart"];
    for (const name of events)
      window.addEventListener(name, input, { passive: true, capture: true });
    const interval = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("admin-activity");
      channel.current.onmessage = (event) => sync(event.data);
    }
    return () => {
      channel.current?.close();
      channel.current = null;
      window.clearInterval(interval);
      for (const name of events) window.removeEventListener(name, input, true);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [interact, tick, sync]);

  if (seconds === null || (clock.current.absolute && hardLimitDismissed))
    return null;
  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogTitle>Admin session ending soon</AlertDialogTitle>
        <AlertDialogDescription>
          {clock.current.absolute
            ? "Your 24-hour session limit is approaching. Save your work and sign in again."
            : "There’s been no recent activity in the admin panel."}{" "}
          Automatic sign-out in{" "}
          <span className="tabular-nums">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          </span>
          .
        </AlertDialogDescription>
        {failed && (
          <p role="alert">
            Couldn’t extend the session. Check your connection and try again.
          </p>
        )}
        <AlertDialogFooter>
          <Button variant="outline" onClick={logout}>
            Sign out now
          </Button>
          {clock.current.absolute ? (
            <Button onClick={() => dismissHardLimit(true)}>
              Return to work
            </Button>
          ) : (
            <Button onClick={() => void interact(true)}>Stay signed in</Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
