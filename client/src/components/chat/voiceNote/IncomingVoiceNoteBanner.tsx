// client/src/components/chat/voiceNote/IncomingVoiceNoteBanner.tsx
// App-wide banner: surfaces an incoming voice-note offer anywhere in the app
// (the exchange is time-sensitive and both users are online). Owns the receiver
// machine, the WebRTC receiver session, and one-time playback. Visuals are a
// functional placeholder pending the Claude Design pass (Task 11).

import { useCallback, useEffect, useReducer, useRef } from "react";
import { useWebSocket } from "@/contexts/WebSocketContext";
import { createReceiverSession } from "@/lib/voiceNote/webrtcVoice";
import { receiverReducer, initialReceiver } from "@/lib/voiceNote/voiceNoteMachine";
import { VOICE_NOTE_WS } from "@shared/voiceNote";
import { Mic } from "lucide-react";

const ANSWER_TIMEOUT_MS = 30_000;

function useIncomingVoiceNote() {
  const { sendSignal, onSignal } = useWebSocket();
  const [state, dispatch] = useReducer(receiverReducer, undefined, initialReceiver);
  const sessionRef = useRef<ReturnType<typeof createReceiverSession> | null>(null);
  const offerSdpRef = useRef<string>("");
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const playbackUrlRef = useRef<string | null>(null);
  const blobReceivedRef = useRef(false);
  const resolvedRef = useRef(false);
  const inFlightRef = useRef(false);

  const resolveOnce = useCallback((offerId: string, outcome: "accepted" | "missed") => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    sendSignal({ type: VOICE_NOTE_WS.RESOLVE, offerId, outcome });
  }, [sendSignal]);

  const cleanup = useCallback(() => {
    clearTimeout(timeoutRef.current);
    if (playbackUrlRef.current) { URL.revokeObjectURL(playbackUrlRef.current); playbackUrlRef.current = null; }
    sessionRef.current?.close();
    sessionRef.current = null;
    inFlightRef.current = false;
  }, []);

  useEffect(() => onSignal((data) => {
    if (data.type === VOICE_NOTE_WS.OFFER) {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      resolvedRef.current = false;
      blobReceivedRef.current = false;
      offerSdpRef.current = data.sdp;
      const offerId = data.offerId;
      dispatch({ type: "OFFER", fromUserId: data.fromUserId, offerId, durationSec: data.durationSec });
      clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => {
        resolveOnce(offerId, "missed");
        dispatch({ type: "TIMEOUT" });
        cleanup();
      }, ANSWER_TIMEOUT_MS);
    } else if (data.type === VOICE_NOTE_WS.CANCEL) {
      dispatch({ type: "CANCELLED" }); cleanup();
    } else if (data.type === VOICE_NOTE_WS.ICE) {
      sessionRef.current?.addIce(data.candidate);
    }
  }), [onSignal, resolveOnce, cleanup]);

  const accept = useCallback(async () => {
    if (state.status !== "incoming" || sessionRef.current) return; // guard double-tap / wrong state
    clearTimeout(timeoutRef.current); // answered — cancel the no-answer timeout
    const fromUserId = state.fromUserId!;
    const offerId = state.offerId!;
    dispatch({ type: "ACCEPT" });
    const iceRes = await fetch("/api/voice/ice-servers", { credentials: "include" }).then((r) => r.json()).catch(() => ({ iceServers: [] }));
    const session = createReceiverSession({
      createPeer: () => new RTCPeerConnection({ iceServers: iceRes.iceServers ?? [] }),
      onIce: (candidate) => sendSignal({ type: VOICE_NOTE_WS.ICE, toUserId: fromUserId, offerId, candidate }),
    });
    sessionRef.current = session;
    session.onFailed(() => {
      if (blobReceivedRef.current) { cleanup(); return; } // blob already local; ignore a late ICE drop
      dispatch({ type: "FAIL" });
      resolveOnce(offerId, "missed");
      cleanup();
    });
    session.onComplete(async (blob) => {
      blobReceivedRef.current = true;
      dispatch({ type: "BLOB" });
      const url = URL.createObjectURL(blob);
      playbackUrlRef.current = url;
      const audio = new Audio(url);
      audio.onended = () => { dispatch({ type: "PLAYED" }); resolveOnce(offerId, "accepted"); cleanup(); };
      try {
        await audio.play();
      } catch (err) {
        console.warn("voice-note: autoplay blocked, resolving accepted", err);
        dispatch({ type: "PLAYED" }); resolveOnce(offerId, "accepted"); cleanup();
      }
    });
    const answerSdp = await session.accept(offerSdpRef.current);
    sendSignal({ type: VOICE_NOTE_WS.ANSWER, toUserId: fromUserId, offerId, sdp: answerSdp });
  }, [state, sendSignal, resolveOnce, cleanup]);

  const decline = useCallback(() => {
    if (state.fromUserId && state.offerId) {
      sendSignal({ type: VOICE_NOTE_WS.REJECT, toUserId: state.fromUserId, offerId: state.offerId });
    }
    dispatch({ type: "DECLINE" });
    cleanup();
  }, [state, sendSignal, cleanup]);

  return { state, accept, decline };
}

export function IncomingVoiceNoteBanner() {
  const { state, accept, decline } = useIncomingVoiceNote();
  if (state.status !== "incoming" && state.status !== "connecting" && state.status !== "playing") return null;

  return (
    <div className="fixed left-1/2 top-4 z-50 flex -translate-x-1/2 items-center gap-3 rounded-stamp border border-border bg-card px-4 py-3 shadow-paper-2">
      <Mic className="h-5 w-5 text-primary" />
      <span className="font-mono text-sm">
        {state.status === "incoming"
          ? `Voice note · ${state.durationSec ?? 0}s`
          : state.status === "connecting" ? "Connecting…" : "Playing…"}
      </span>
      {state.status === "incoming" && (
        <>
          <button type="button" onClick={accept} className="rounded-stamp bg-primary px-3 py-1 text-sm text-primary-foreground">Accept</button>
          <button type="button" onClick={decline} className="rounded-stamp border border-border px-3 py-1 text-sm">Decline</button>
        </>
      )}
    </div>
  );
}
