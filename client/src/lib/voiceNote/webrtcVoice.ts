// One-shot P2P blob transfer over a single RTCDataChannel. Sender chunks the blob;
// receiver reassembles. SDP/ICE are surfaced to the caller (the hook relays them
// over the WebSocket). The peer factory is injected so this unit-tests in node.

const DEFAULT_CHUNK = 16 * 1024;
const HEADER = "VNHDR:"; // followed by JSON { bytes }
const DONE = "VNDONE";
const ACK = "VNACK"; // receiver → sender: full blob reassembled + validated
const HIGH_WATER = 1 << 20; // 1 MB — safely below Chrome's ~16 MB SCTP send-buffer cap

export interface SessionDeps {
  createPeer: () => RTCPeerConnection;
  onIce: (candidate: RTCIceCandidateInit) => void;
  chunkBytes?: number;
}

export function createSenderSession(deps: SessionDeps) {
  const peer = deps.createPeer();
  const chunkBytes = deps.chunkBytes ?? DEFAULT_CHUNK;
  const chan = peer.createDataChannel("voice-note");
  (chan as any).binaryType = "arraybuffer";
  let pendingBlob: Blob | null = null;
  let failCb: (r: string) => void = () => {};
  let sentCb: () => void = () => {};

  peer.onicecandidate = (e) => { if (e.candidate) deps.onIce(e.candidate.toJSON()); };
  peer.oniceconnectionstatechange = () => {
    const st = peer.iceConnectionState;
    if (st === "failed" || st === "disconnected") failCb("connection");
  };
  chan.onopen = async () => { if (pendingBlob) await sendBlob(chan, pendingBlob, chunkBytes); };
  // Receiver acks once it has reassembled + validated the full blob.
  chan.onmessage = (m) => { if (m.data === ACK) sentCb(); };

  async function start(blob: Blob): Promise<string> {
    pendingBlob = blob;
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    return offer.sdp ?? "";
  }
  async function acceptAnswer(sdp: string): Promise<void> {
    await peer.setRemoteDescription({ type: "answer", sdp });
  }
  async function addIce(candidate: RTCIceCandidateInit): Promise<void> {
    try { await peer.addIceCandidate(candidate); } catch (err) { console.debug("voice-note: addIceCandidate ignored", err); }
  }
  function onFailed(cb: (r: string) => void) { failCb = cb; }
  function onSent(cb: () => void) { sentCb = cb; }
  function close() { try { chan.close(); } catch {} try { peer.close(); } catch {} }

  return { start, acceptAnswer, addIce, onFailed, onSent, close };
}

async function sendBlob(chan: RTCDataChannel, blob: Blob, chunkBytes: number): Promise<void> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  chan.send(`${HEADER}${JSON.stringify({ bytes: buf.byteLength, mime: blob.type })}`);
  chan.bufferedAmountLowThreshold = HIGH_WATER / 2;
  for (let off = 0; off < buf.byteLength; off += chunkBytes) {
    // Backpressure: if the SCTP send buffer is filling up, wait for it to drain.
    // `undefined > HIGH_WATER` is false so this is a no-op for test fakes that
    // don't expose bufferedAmount.
    if (chan.bufferedAmount > HIGH_WATER) {
      await new Promise<void>((resolve) => {
        const handler = () => resolve();
        if (typeof (chan as any).addEventListener === "function") {
          chan.addEventListener("bufferedamountlow", handler, { once: true });
        } else {
          // Fallback for environments where only the on* property API is available.
          (chan as any).onbufferedamountlow = () => {
            (chan as any).onbufferedamountlow = null;
            resolve();
          };
        }
      });
    }
    chan.send(buf.slice(off, Math.min(off + chunkBytes, buf.byteLength)));
  }
  chan.send(DONE);
}

export function createReceiverSession(deps: SessionDeps) {
  const peer = deps.createPeer();
  let completeCb: (b: Blob) => void = () => {};
  let failCb: (r: string) => void = () => {};
  let expected = 0;
  let mime = "audio/webm";
  const parts: Uint8Array[] = [];
  let dataChan: RTCDataChannel | null = null;

  peer.onicecandidate = (e) => { if (e.candidate) deps.onIce(e.candidate.toJSON()); };
  peer.oniceconnectionstatechange = () => {
    const st = peer.iceConnectionState;
    if (st === "failed" || st === "disconnected") failCb("connection");
  };
  peer.ondatachannel = (ev) => {
    const chan = ev.channel;
    dataChan = chan;
    (chan as any).binaryType = "arraybuffer";
    chan.onmessage = (m) => handleChunk(m.data);
  };

  function handleChunk(data: any) {
    if (typeof data === "string") {
      if (data.startsWith(HEADER)) {
        const meta = JSON.parse(data.slice(HEADER.length));
        expected = meta.bytes; mime = meta.mime || mime;
      } else if (data === DONE) {
        const merged = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
        let o = 0; for (const p of parts) { merged.set(p, o); o += p.byteLength; }
        if (merged.byteLength !== expected) { failCb("incomplete"); return; }
        // Ack full receipt back over the same channel so the sender can finalize.
        if (dataChan && (dataChan.readyState === undefined || dataChan.readyState === "open")) {
          try { dataChan.send(ACK); } catch (err) { console.debug("voice-note: ack send failed", err); }
        }
        completeCb(new Blob([merged], { type: mime }));
      }
      return;
    }
    parts.push(new Uint8Array(data));
  }

  async function accept(offerSdp: string): Promise<string> {
    await peer.setRemoteDescription({ type: "offer", sdp: offerSdp });
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    return answer.sdp ?? "";
  }
  async function addIce(candidate: RTCIceCandidateInit): Promise<void> {
    try { await peer.addIceCandidate(candidate); } catch (err) { console.debug("voice-note: addIceCandidate ignored", err); }
  }
  function onComplete(cb: (b: Blob) => void) { completeCb = cb; }
  function onFailed(cb: (r: string) => void) { failCb = cb; }
  function close() { try { peer.close(); } catch {} }

  return { accept, addIce, onComplete, onFailed, close };
}
