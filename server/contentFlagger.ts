/**
 * Minimal automatic content flagger — pure, local, no network.
 *
 * `scanText` looks for a few well-known kinds of risky content and says which
 * categories matched. It never sees who wrote the text and never acts: the
 * caller (server/contentFlagReports.ts) files a report for a human to review.
 * User content never leaves the server for this.
 *
 * Word lists live in server/contentFlaggerTerms.ts so an operator can edit them.
 * `matched` holds rule labels and list entries only — never the user's own
 * text (numbers, addresses, links) — so it is safe to store and show.
 */
import { protectiveAccount } from "./ageAssessment";
import { abuseMaterialRequest } from "./minorContactRules";
import { askedToStop, directedInsult, directedText, directThreat } from "./directedLanguage";
import {
  CSAE_INDICATOR_TERMS, MINOR_TERMS, SEXUAL_TERMS, SOLICITATION_PHRASES,
  OFFPLATFORM_TERMS, SCAM_PHRASES, SLUR_TERMS, ALLOWED_LINK_DOMAINS,
} from "./contentFlaggerTerms";

export const FLAG_CATEGORIES = [
  "csae", "direct_threat", "sexual_solicitation", "contact_or_offplatform", "link", "scam", "harassment_slur",
  // Found by server/repeatMessages.ts, never by scanText.
  "repeated_message",
] as const;
export type FlagCategory = typeof FLAG_CATEGORIES[number];

export interface ScanResult {
  categories: FlagCategory[];
  matched: string[];
}

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s" };

/**
 * Two normalised forms of the text:
 *  - `plain`: lower case, zero-width characters removed, Bangla digits as
 *    ASCII, whitespace collapsed — for numbers, addresses and links;
 *  - `words`: `plain` with basic leetspeak folded — for word lists.
 */
export function normalizeForScan(text: string): { plain: string; words: string } {
  const plain = (text ?? "")
    .normalize("NFKC")
    .replace(ZERO_WIDTH, "")
    .toLowerCase()
    .replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09E6))
    .replace(/\s+/g, " ")
    .trim();
  const words = plain.replace(/[013457@$]/g, (c) => LEET[c] ?? c);
  return { plain, words };
}

const ASCII_ONLY = /^[\x20-\x7E]+$/;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A matcher for one list entry: whole-word for Latin text, substring for Bangla script. */
function termMatcher(rawTerm: string): (words: string) => boolean {
  // Normalise the entry exactly like the scanned text, so an entry pasted with a
  // zero-width joiner or a precomposed Bangla letter still matches.
  const term = normalizeForScan(rawTerm).words;
  if (!ASCII_ONLY.test(term)) return (words) => words.includes(term);
  const body = escapeRegex(term).replace(/ /g, "\\s+");
  const re = new RegExp(`(?<![a-z0-9])${body}(?![a-z0-9])`);
  return (words) => re.test(words);
}

function listMatcher(terms: string[]): (words: string) => string[] {
  const matchers = terms.map((t) => ({ term: t, test: termMatcher(t) }));
  return (words) => matchers.filter((m) => m.test(words)).map((m) => m.term);
}

const matchCsaeIndicator = listMatcher(CSAE_INDICATOR_TERMS);
const matchMinor = listMatcher(MINOR_TERMS);
const matchSexual = listMatcher(SEXUAL_TERMS);
const matchSolicitation = listMatcher(SOLICITATION_PHRASES);
const matchOffplatform = listMatcher(OFFPLATFORM_TERMS);
const matchScam = listMatcher(SCAM_PHRASES);
const matchSlur = listMatcher(SLUR_TERMS);

// An age under 18 stated as an age: "im 14", "age 15", "13 yo", "16 years old", "15 bochor".
const MINOR_AGE_PATTERNS: RegExp[] = [
  /(?<![a-z0-9])(?:i'?m|i am|age|aged|boyosh|boyos|boyas)\s*:?\s*(?:1[0-7]|[5-9])(?![0-9])/,
  /(?<![0-9])(?:1[0-7]|[5-9])\s*(?:yo|y\/o|yrs?|years?(?:\s+old)?|bochor|bosor|bochorer)(?![a-z])/,
  // A school class (1–10) as a minor marker: "class 8", "class 8 er".
  /(?<![a-z0-9])class\s*(?:10|[1-9])(?![0-9])/,
  // Bangla: "বয়স ১৪" (digits already folded to ASCII; the word normalised like the text).
  new RegExp(`${normalizeForScan("বয়স").plain}\\s*(?:1[0-7]|[5-9])(?![0-9])`),
];

// Phone numbers: a Bangladeshi mobile (01[3-9] + 8 digits, optional +88/88), or
// any run of 10–15 digits. Separators between digits are ignored.
const BD_MOBILE = /(?:\+?88)?01[3-9]\d{8}(?!\d)/;
const LONG_NUMBER = /(?<!\d)\+?\d{10,15}(?!\d)/;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/;

const URL_PATTERNS: RegExp[] = [
  /https?:\/\/([^\s/?#]+)[^\s]*/g,
  /(?<![a-z0-9.@/-])(www\.[^\s/?#]+)[^\s]*/g,
  /(?<![a-z0-9.@/-])((?:[a-z0-9-]+\.)+(?:com|net|org|xyz|link|io|me|ly|bd|info|top|site|online|click|club|live|app|co|tk|gg|biz|shop|store|win|vip))(?![a-z0-9-])(?:\/[^\s]*)?/g,
];

function isAllowedHost(host: string): boolean {
  const h = host.replace(/^www\./, "").replace(/:\d+$/, "");
  return ALLOWED_LINK_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`));
}

function hasForeignLink(plain: string): boolean {
  for (const pattern of URL_PATTERNS) {
    for (const m of plain.matchAll(pattern)) {
      if (!isAllowedHost(m[1])) return true;
    }
  }
  return false;
}

export function chatSignal(text: string): "language" | "threat" | undefined {
  const words = directedText(normalizeForScan(text).words);
  if (directThreat(words)) return "threat";
  if (directedInsult(words)) return "language";
}

export function checkInKind(signal: ReturnType<typeof chatSignal>, muted: boolean, previous?: string) {
  if (!muted || signal !== "language") return signal;
  return previous && askedToStop(previous) ? "boundary" as const : undefined;
}

/** Scan one piece of user text. Returns null when nothing matched. */
export function scanText(text: string): ScanResult | null {
  if (!text) return null;
  const { plain, words } = normalizeForScan(text);
  if (!plain) return null;

  const found = new Map<FlagCategory, string[]>();
  const add = (category: FlagCategory, labels: string[]) => {
    if (labels.length === 0) return;
    found.set(category, [...(found.get(category) ?? []), ...labels]);
  };

  // csae: an indicator term, or a minor marker together with a sexual term.
  add("csae", matchCsaeIndicator(words));
  const minorMarkers = [
    ...matchMinor(words),
    ...(MINOR_AGE_PATTERNS.some((re) => re.test(plain)) ? ["minor_age"] : []),
  ];
  const protective = protectiveAccount(plain);
  const sexual = protective ? [] : matchSexual(words.replace(/\bsex education\b/g, " "));
  if (minorMarkers.length > 0 && sexual.length > 0) {
    add("csae", [...minorMarkers, ...sexual]);
  }
  // Asking for, sending or trading child abuse material (minorContactRules.ts).
  if (!protective && abuseMaterialRequest(plain)) add("csae", ["abuse_material_request"]);

  if (!protective) add("sexual_solicitation", matchSolicitation(words));

  const joinedDigits = plain.replace(/(?<=\d)[\s\-.()]+(?=\d)/g, "");
  const contact: string[] = [];
  if (BD_MOBILE.test(joinedDigits) || LONG_NUMBER.test(joinedDigits)) contact.push("phone_number");
  if (EMAIL.test(plain)) contact.push("email_address");
  contact.push(...matchOffplatform(words));
  add("contact_or_offplatform", contact);

  if (hasForeignLink(plain)) add("link", ["url"]);
  add("scam", matchScam(words));
  const directed = directedText(words);
  if (directThreat(directed)) add("direct_threat", ["direct_threat"]);
  add("harassment_slur", matchSlur(directed));

  if (found.size === 0) return null;
  const categories = FLAG_CATEGORIES.filter((c) => found.has(c));
  const matched = Array.from(new Set(categories.flatMap((c) => found.get(c)!)));
  return { categories, matched };
}
