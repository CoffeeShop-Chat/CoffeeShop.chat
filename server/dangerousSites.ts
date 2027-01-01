/**
 * Refuses links to sites known to be dangerous (phishing and scams).
 *
 * The server downloads a public list once a day and keeps it in memory; every
 * check happens here, so no one's message or link is sent to anyone. The list
 * is Phishing.Database (MIT licence, https://github.com/Phishing-Database),
 * about 390,000 host names.
 *
 * Fails open: with no list yet, nothing is refused on this ground (the other
 * link rules still hold), and a download that fails or looks wrong leaves the
 * last good list in place. It cannot know a site nobody has reported yet, nor
 * where a link shortener leads.
 *
 * Kept as sorted 48-bit hashes: 3 MB instead of some 40 MB of strings. Two
 * names sharing a hash by chance is about one in 700 million per look-up.
 */
import { createHash } from "crypto";
import { domainToASCII } from "url";
import { normalizeForScan } from "./contentFlagger";

const DEFAULT_URL = "https://phish.co.za/latest/phishing-domains-ACTIVE.txt";
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
/** A real list is far longer; an error page or a cut-off file is not. */
const MIN_SITES = 10_000;
const MAX_BYTES = 50 * 1024 * 1024;

/** Well-known sites the list names as a whole by mistake (checked 2027-01-01 against the 50,000 most visited). */
const NOT_DANGEROUS = new Set([
  "coffeeshop.chat", "sites.google.com", "amazon.ie", "name.com", "nflxvideo.net", "getpocket.com",
  "mercadolibre.com.ar", "mercadolibre.cl", "mercadolibre.com.uy",
]);

let sites = new Float64Array(0);
let etag: string | null = null;

/** DANGEROUS_SITES_URL: another list (https, one host name a line), or "off". Unset: on in production only. */
export function dangerousSitesUrl(
  raw: string | undefined = process.env.DANGEROUS_SITES_URL,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string | null {
  const value = (raw ?? "").trim();
  if (!value) return nodeEnv === "production" ? DEFAULT_URL : null;
  return /^https:\/\/\S+$/i.test(value) ? value : null;
}

function key(host: string): number {
  return createHash("sha256").update(host).digest().readUIntBE(0, 6);
}

function listed(host: string): boolean {
  const wanted = key(host);
  let low = 0;
  let high = sites.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (sites[mid] === wanted) return true;
    if (sites[mid] < wanted) low = mid + 1; else high = mid - 1;
  }
  return false;
}

const HOST = /^(?:[a-z0-9_-]+\.)+[a-z0-9-]{2,}$/;

/** Replaces the list. Returns how many sites it holds; a list that is too short is not taken. */
export async function useDangerousSites(text: string): Promise<number> {
  const lines = text.split("\n");
  const keys: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const host = lines[i].trim().toLowerCase().replace(/^www\./, "");
    if (HOST.test(host) && !NOT_DANGEROUS.has(host)) keys.push(key(host));
    // Let requests through: hashing the whole list at once would hold the server up.
    if (i % 5000 === 4999) await new Promise((resolve) => setImmediate(resolve));
  }
  if (keys.length >= MIN_SITES) sites = Float64Array.from(keys).sort();
  return keys.length;
}

/** For tests. */
export function clearDangerousSites(): void {
  sites = new Float64Array(0);
  etag = null;
}

/** Whether the text names a listed site, or an address under one, in any way of writing it. */
export function hasDangerousLink(text: string | null | undefined): boolean {
  if (!text || sites.length === 0) return false;
  for (const token of normalizeForScan(text).plain.split(/[\s/\\:?#@,;!()<>[\]{}"'`|*=&]+/)) {
    if (!token.includes(".")) continue;
    const host = (/[^\x20-\x7e]/.test(token) ? domainToASCII(token) : token).replace(/^\.+|\.+$/g, "");
    const labels = host.split(".");
    if (labels.length > 40) continue;
    for (let i = 0; i < labels.length - 1; i++) {
      const name = labels.slice(i).join(".");
      if (NOT_DANGEROUS.has(name)) break;
      if (listed(name)) return true;
    }
  }
  return false;
}

export async function loadDangerousSites(
  url: string,
  get: typeof fetch = fetch,
): Promise<"loaded" | "unchanged" | "failed"> {
  try {
    const response = await get(url, {
      headers: etag ? { "If-None-Match": etag } : {},
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status === 304) return "unchanged";
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.arrayBuffer();
    if (body.byteLength > MAX_BYTES) throw new Error("the list is too large");
    const count = await useDangerousSites(Buffer.from(body).toString("utf8"));
    if (count < MIN_SITES) throw new Error(`only ${count} sites in the list`);
    etag = response.headers.get("etag");
    console.log(`Dangerous sites: ${count} loaded`);
    return "loaded";
  } catch (error) {
    console.error(`Dangerous sites: could not load the list (${error instanceof Error ? error.message : "unknown error"}); ${sites.length} kept`);
    return "failed";
  }
}

/** Loads the list now and once a day, or an hour later after a failure. Never holds up the start. */
export function keepDangerousSitesFresh(): void {
  const url = dangerousSitesUrl();
  if (!url) {
    console.log("Dangerous sites: check is off");
    return;
  }
  const run = async () => {
    const result = await loadDangerousSites(url);
    setTimeout(run, result === "failed" ? RETRY_MS : DAY_MS).unref();
  };
  void run();
}
