/**
 * Recognises the same message sent to many people, the usual shape of spam.
 *
 * `messageFingerprints` reduces a text to keyed hashes of the parts a spammer
 * reuses: every link, long number and @handle, and the first and last eight
 * words. Two word groups instead of the whole text, so putting each person's
 * name at the start or a random ending on the end does not hide the copy.
 * Digits, punctuation, emoji and letter case are ignored in the words.
 *
 * Short texts without a link, number or handle have no fingerprint there: "hi,
 * how are you doing?" goes to many people for good reasons. A short ad does
 * too, so `shortTextFingerprint` covers the ones that say more than a greeting.
 * Those copies are delivered; moderators get a flag (founder, 2027-01-02).
 *
 * Pure apart from reading the environment; checkOutreach in server/routes.ts
 * counts people per fingerprint. Only hashes are kept, for a day.
 */
import { createHmac, randomBytes } from "crypto";
import { normalizeForScan } from "./contentFlagger";
import { findLinks } from "./newAccount";

const DEFAULT_MAX_PEOPLE = 5;
const GROUP_WORDS = 8;
/** Scripts and tricks that leave out spaces: compare the whole text instead. */
const UNSPACED_LETTERS = 40;
/** At most this many counters per message, so a text full of links stays cheap. */
const MAX_PRINTS = 6;

const secret = process.env.IP_HASH_SECRET || randomBytes(32).toString("hex");

/** REPEAT_MESSAGE_MAX_PEOPLE: how many people who never replied may get the same message in a day (default 5). */
export function repeatMessageMaxPeople(raw: string | undefined = process.env.REPEAT_MESSAGE_MAX_PEOPLE): number {
  const value = Number((raw ?? "").trim());
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_MAX_PEOPLE;
}

/** Words of a greeting or small talk; a short text needs MIN_OTHER_WORDS besides these. */
const SMALL_TALK = new Set(normalizeForScan(`
  hi hello hey hola there dear good morning afternoon evening night how are r you u your doing going today
  whats what s up is it nice to meet where from who i am im m my name and the a an please thanks
  salam assalamu alaikum assalamualaikum kemon acho achen achis aso asen ki khobor tumi apni tui bhai vai apu
  হাই হ্যালো হেই সালাম আসসালামু আলাইকুম আসসালামুয়ালাইকুম কেমন আছ আছো আছেন আছিস কি কী খবর তুমি আপনি তুই ভাই আপু
`).plain.split(" "));
const MIN_OTHER_WORDS = 5;

const fingerprint = (part: string) =>
  createHmac("sha256", secret).update(`repeat-message:${part}`).digest("hex").slice(0, 32);

const wordsOf = (plain: string) => plain.replace(/[^\p{L}\p{M}\s]/gu, " ").split(/\s+/).filter(Boolean);

/** The whole of a short text that messageFingerprints has nothing for, unless it is only small talk. */
export function shortTextFingerprint(text: string): string | null {
  if (messageFingerprints(text).length > 0) return null;
  const words = wordsOf(normalizeForScan(text).plain);
  if (words.filter((word) => !SMALL_TALK.has(word)).length < MIN_OTHER_WORDS) return null;
  return fingerprint(`short:${words.join(" ")}`);
}

export function messageFingerprints(text: string): string[] {
  const parts = new Set<string>();
  // Emails first, or every address at one mail provider would count as the same link.
  const plain = normalizeForScan(text).plain
    .replace(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g, (email) => { parts.add(`email:${email}`); return " "; });

  for (const link of findLinks(plain)) {
    const clean = link.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/.,!?)\]]+$/, "");
    // Inviting people to this site is not spam by itself.
    if (!/^coffeeshop\.chat(?:\/|$)/.test(clean)) parts.add(`link:${clean}`);
  }
  const joinedDigits = plain.replace(/(?<=\d)[\s\-.()]+(?=\d)/g, "");
  for (const number of joinedDigits.match(/\d{10,15}/g) ?? []) parts.add(`number:${number.slice(-10)}`);
  for (const [, handle] of plain.matchAll(/(?<![a-z0-9._%+-])@([a-z0-9_.]{4,})/g)) parts.add(`handle:${handle.replace(/\.+$/, "")}`);

  const words = wordsOf(plain);
  if (words.length >= GROUP_WORDS) {
    parts.add(`words:${words.slice(0, GROUP_WORDS).join(" ")}`);
    parts.add(`words:${words.slice(-GROUP_WORDS).join(" ")}`);
  } else if (words.join("").length >= UNSPACED_LETTERS) {
    parts.add(`words:${words.join(" ")}`);
  }

  // The word groups were added last; keep them when there are too many links.
  return Array.from(parts).slice(-MAX_PRINTS).map(fingerprint);
}
