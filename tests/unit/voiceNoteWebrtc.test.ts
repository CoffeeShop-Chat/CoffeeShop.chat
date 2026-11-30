import { describe, it, expect, vi } from "vitest";
import { Blob } from "node:buffer";
import { createSenderSession, createReceiverSession } from "@/lib/voiceNote/webrtcVoice";

// A pair of fake RTCPeerConnections wired so sender's datachannel messages arrive
// at the receiver. SDP/ICE are stubbed (the harness shuttles them directly).
function makeLinkedPeers() {
  const senderChan = makeChannel();
  const receiverChan = makeChannel();
  senderChan.peer = receiverChan;
  receiverChan.peer = senderChan;

  function makeChannel(): any {
    return {
      peer: null as any,
      binaryType: "arraybuffer",
      onopen: null as any,
      onmessage: null as any,
      readyState: "open",
      send(data: any) { setTimeout(() => this.peer.onmessage?.({ data }), 0); },
      close() {},
    };
  }

  const senderPeer: any = {
    _chan: senderChan,
    createDataChannel: () => senderChan,
    createOffer: async () => ({ type: "offer", sdp: "s" }),
    setLocalDescription: vi.fn(), setRemoteDescription: vi.fn(),
    addIceCandidate: vi.fn(), onicecandidate: null, oniceconnectionstatechange: null,
    close: vi.fn(), localDescription: { type: "offer", sdp: "s" },
  };
  const receiverPeer: any = {
    ondatachannel: null,
    createAnswer: async () => ({ type: "answer", sdp: "a" }),
    setLocalDescription: vi.fn(), setRemoteDescription: vi.fn(),
    addIceCandidate: vi.fn(), onicecandidate: null, oniceconnectionstatechange: null,
    close: vi.fn(), localDescription: { type: "answer", sdp: "a" },
  };
  // Fire the receiver's datachannel + both opens after wiring.
  setTimeout(() => {
    receiverPeer.ondatachannel?.({ channel: receiverChan });
    senderChan.onopen?.(); receiverChan.onopen?.();
  }, 0);
  return { senderPeer, receiverPeer };
}

describe("webrtcVoice transfer", () => {
  it("receiver fails on an incomplete transfer", async () => {
    // Build a minimal fake receiver peer — no linked-pair harness needed.
    const fakeChan: any = {
      binaryType: "arraybuffer",
      onmessage: null as any,
    };
    const fakePeer: any = {
      ondatachannel: null,
      onicecandidate: null,
      oniceconnectionstatechange: null,
      setRemoteDescription: vi.fn(),
      createAnswer: async () => ({ type: "answer", sdp: "a" }),
      setLocalDescription: vi.fn(),
      addIceCandidate: vi.fn(),
      close: vi.fn(),
    };

    const failedWith: Promise<string> = new Promise((resolve) => {
      const recv = createReceiverSession({ createPeer: () => fakePeer, onIce: vi.fn() });
      recv.onFailed(resolve);
      recv.accept("offer-sdp");
    });

    // Fire ondatachannel to hand the channel to the receiver session.
    fakePeer.ondatachannel?.({ channel: fakeChan });

    // Push: header claiming 100 bytes, one 4-byte chunk, then DONE.
    const header = `VNHDR:${JSON.stringify({ bytes: 100, mime: "audio/webm" })}`;
    fakeChan.onmessage?.({ data: header });
    fakeChan.onmessage?.({ data: new Uint8Array([1, 2, 3, 4]).buffer });
    fakeChan.onmessage?.({ data: "VNDONE" });

    const reason = await failedWith;
    expect(reason).toBe("incomplete");
  });

  it("round-trips a blob sender → receiver", async () => {
    const { senderPeer, receiverPeer } = makeLinkedPeers();
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const blob = new Blob([payload], { type: "audio/webm" });

    const received: Promise<Blob> = new Promise((resolve) => {
      const recv = createReceiverSession({ createPeer: () => receiverPeer, onIce: vi.fn(), chunkBytes: 4 });
      recv.onComplete(resolve);
      recv.accept("offer-sdp");
    });

    const sender = createSenderSession({ createPeer: () => senderPeer, onIce: vi.fn(), chunkBytes: 4 });
    const sent: Promise<void> = new Promise((resolve) => sender.onSent(resolve));
    await sender.start(blob);
    sender.acceptAnswer("answer-sdp");

    const out = await received;
    const bytes = new Uint8Array(await out.arrayBuffer());
    expect(Array.from(bytes)).toEqual(Array.from(payload));

    // The receiver's VNACK travels back over the same channel to the sender.
    await sent;
  });
});
