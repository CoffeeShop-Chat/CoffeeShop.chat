import type { Server } from "http";

/**
 * How long the app keeps an idle connection open for the proxy in front of it.
 *
 * Node closes an idle kept-alive connection after about five seconds. A reverse
 * proxy keeps its connections to the app for reuse far longer (Caddy: two
 * minutes) and only learns that one was closed when it writes to it. A request
 * sent at that moment is lost. The proxy repeats a GET by itself; a POST comes
 * back to the person as a 502, which the app shows as "Message not sent".
 * Seen on production on 2026-12-31: six such resets in two hours of play, all
 * of them on POSTs.
 *
 * So the app has to outwait the proxy: it keeps an idle connection longer than
 * the proxy would reuse it, and the proxy is then the one that closes.
 */
export const DEFAULT_KEEP_ALIVE_MS = 130_000;

/** HTTP_KEEP_ALIVE_SECONDS: whole seconds from 1 to 3600; anything else keeps the default. */
export function keepAliveMs(raw: string | undefined = process.env.HTTP_KEEP_ALIVE_SECONDS): number {
  const text = (raw ?? "").trim();
  const seconds = Number(text);
  return text !== "" && Number.isSafeInteger(seconds) && seconds >= 1 && seconds <= 3600
    ? seconds * 1000
    : DEFAULT_KEEP_ALIVE_MS;
}

export function outwaitTheProxy(server: Server, ms: number = keepAliveMs()): void {
  server.keepAliveTimeout = ms;
}
