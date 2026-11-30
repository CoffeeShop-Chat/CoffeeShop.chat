// Parses the VOICE_ICE_SERVERS env (JSON array of RTCIceServer) for the client.
// STUN-only by default; provisioning TURN is a separate ops task. Fail-soft: any
// parse error degrades to the public STUN default rather than breaking the feature.

export const DEFAULT_STUN = "stun:stun.l.google.com:19302";

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export function parseIceServers(raw: string | undefined): IceServer[] {
  if (!raw || raw.trim() === "") return [{ urls: DEFAULT_STUN }];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((s) => s && typeof s === "object" && "urls" in s)) {
      return parsed as IceServer[];
    }
    return [{ urls: DEFAULT_STUN }];
  } catch {
    return [{ urls: DEFAULT_STUN }];
  }
}
