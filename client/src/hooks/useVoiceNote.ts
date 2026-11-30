// client/src/hooks/useVoiceNote.ts
// Orchestrates the voice-note handshake for the CURRENT conversation (sender side)
// and exposes the sender state. All real logic lives in the tested modules; this
// hook only sequences them and relays signaling over the WebSocket.

import { useCallback, useEffect, useReducer, useRef } from "react";
import { useWebSocket } from "@/contexts/WebSocketContext";
import { createRecorder, RecorderError } from "@/lib/voiceNote/recorder";
import { createSenderSession } from "@/lib/voiceNote/webrtcVoice";
import { senderReducer, initialSender } from "@/lib/voiceNote/voiceNoteMachine";
import { useToast } from "@/hooks/use-toast";
import { VOICE_NOTE_WS } from "@shared/voiceNote";

const OFFER_TIMEOUT_MS = 30_000;

async function fetchIceServers(): Promise<RTCIceServer[]> {
  try {
    const res = await fetch("/api/voice/ice-servers", { credentials: "include" });
    if (!res.ok) return [{ urls: "stun:stun.l.google.com:19302" }];
    return (await res.json()).iceServers;
  } catch {
    return [{ urls: "stun:stun.l.google.com:19302" }];
  }
}

function uuid(): string {
  return (crypto as any).randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

export function useVoiceNote(toUserId: string) {
  const { sendSignal, onSignal } = useWebSocket();
  const { toast } = useToast();
  const [state, dispatch] = useReducer(senderReducer, undefined, initialSender);
  const recorderRef = useRef(createRecorder());
  const sessionRef = useRef<ReturnType<typeof createSenderSession> | null>(null);
  const offerIdRef = useRef<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const durationRef = useRef<number>(0);

  const cleanup = useCallback(() => {
    clearTimeout(timeoutRef.current);
    sessionRef.current?.close();
    sessionRef.current = null;
  }, []);

  // Listen for answer/reject/unavailable/ice for our in-flight offer.
  useEffect(() => onSignal((data) => {
    if (data.offerId !== offerIdRef.current) return;
    if (data.type === VOICE_NOTE_WS.ANSWER) { dispatch({ type: "ACCEPTED" }); sessionRef.current?.acceptAnswer(data.sdp); }
    else if (data.type === VOICE_NOTE_WS.REJECT) { dispatch({ type: "REJECTED" }); cleanup(); }
    else if (data.type === VOICE_NOTE_WS.UNAVAILABLE) { dispatch({ type: "UNAVAILABLE" }); cleanup(); }
    else if (data.type === VOICE_NOTE_WS.ICE) { sessionRef.current?.addIce(data.candidate); }
  }), [onSignal, cleanup]);

  const record = useCallback(async () => {
    dispatch({ type: "RESET" });
    offerIdRef.current = null;
    dispatch({ type: "START_RECORDING" });
    try {
      await recorderRef.current.start();
    } catch (err) {
      // Mic permission denied (or recorder failed): leave the stuck "recording"
      // state and tell the user, instead of an unhandled rejection.
      dispatch({ type: "RESET" });
      const blocked = err instanceof RecorderError && err.code === "permission";
      toast({
        title: blocked ? "Microphone blocked" : "Couldn't start recording",
        description: blocked
          ? "Allow microphone access in your browser to send a voice note."
          : "Please try again.",
        variant: "destructive",
      });
    }
  }, [toast]);

  const sendNote = useCallback(async () => {
    let result;
    try { result = await recorderRef.current.stop(); }
    catch { dispatch({ type: "CANCEL" }); return; }
    durationRef.current = result.durationSec;
    dispatch({ type: "RECORDED", durationSec: result.durationSec });

    const iceServers = await fetchIceServers();
    const offerId = uuid();
    offerIdRef.current = offerId;
    const session = createSenderSession({
      createPeer: () => new RTCPeerConnection({ iceServers }),
      onIce: (candidate) => sendSignal({ type: VOICE_NOTE_WS.ICE, toUserId, offerId, candidate }),
    });
    sessionRef.current = session;
    session.onFailed(() => { dispatch({ type: "FAIL" }); cleanup(); });
    // The receiver acks once it has the full blob; that's our COMPLETE signal.
    // Close only AFTER the ack so the ack actually reaches us.
    session.onSent(() => { dispatch({ type: "COMPLETE" }); cleanup(); });

    const sdp = await session.start(result.blob);
    sendSignal({ type: VOICE_NOTE_WS.OFFER, toUserId, offerId, durationSec: result.durationSec, sdp });

    timeoutRef.current = setTimeout(() => { dispatch({ type: "TIMEOUT" }); cleanup(); }, OFFER_TIMEOUT_MS);
  }, [sendSignal, toUserId, cleanup]);

  const cancel = useCallback(() => {
    if (offerIdRef.current) sendSignal({ type: VOICE_NOTE_WS.CANCEL, toUserId, offerId: offerIdRef.current });
    recorderRef.current.cancel();
    dispatch({ type: "CANCEL" });
    cleanup();
  }, [sendSignal, toUserId, cleanup]);

  useEffect(() => cleanup, [cleanup]);

  return { state, record, sendNote, cancel };
}
