/**
 * Rules for accounts in their first day (pre-launch audit 2026-12-16, open
 * sign-up). With no email or phone at sign-up, a fresh account is free, so
 * what a fresh account can do is what a spammer gets per account:
 *
 *  - at most NEW_ACCOUNT_MAX_NEW_CONTACTS_PER_DAY new conversation partners a
 *    day (replies to people who wrote first are never limited); older accounts
 *    have the looser MAX_NEW_CONTACTS_PER_DAY;
 *  - no links in posts, comments, the bio, or a first message to a stranger;
 *  - a lower post cap (NEW_ACCOUNT_POSTS_PER_15_MIN).
 *
 * Two link rules hold for every account, whatever its age (founder, 2027-01-01):
 * only an account with a confirmed email may share links, and in a chat only
 * once LINK_CHAT_MINUTES have passed since both people had written and the other
 * person has sent LINK_CHAT_REPLIES messages. Links to known dangerous sites
 * are refused from everyone (server/dangerousSites.ts).
 *
 * Registered (email-linked) accounts are NOT exempt from the first-day rules:
 * linking an email is free too, so it says nothing about intent. The window is short enough that real
 * people barely notice it.
 *
 * Pure functions (but for that list); the routes in server/routes.ts apply them.
 */

import { hasDangerousLink } from "./dangerousSites";

const DEFAULT_NEW_ACCOUNT_HOURS = 24;
const DEFAULT_MAX_NEW_CONTACTS = 10;
const DEFAULT_MAX_NEW_CONTACTS_LATER = 40;

/** How many new posts a new account may make in 15 minutes (older accounts: postLimiter's 10). */
export const NEW_ACCOUNT_POSTS_PER_15_MIN = 3;

/** Location changes allowed per hour per account (all accounts, not only new ones). */
export const LOCATION_CHANGES_PER_HOUR = 10;

/** A move shorter than this is GPS jitter, not a location change. */
const LOCATION_CHANGE_MIN_KM = 1;

export const LINKS_NOT_YET_MESSAGE = "Links are available after your first day.";
export const LINKS_NEED_EMAIL_MESSAGE = "Only accounts with a confirmed email can share links. Add yours in your profile.";

/** How long two people must have been chatting before either can send a link. */
export const LINK_CHAT_MINUTES = 5;
/** ...and how many messages the other person must have sent: one reply is not a chat. */
export const LINK_CHAT_REPLIES = 10;
export const LINKS_CHAT_TOO_NEW_MESSAGE =
  `You can send links here after ${LINK_CHAT_MINUTES} minutes of chatting and ${LINK_CHAT_REPLIES} replies from the other person.`;
export const DANGEROUS_LINK_MESSAGE = "That link goes to a site reported as dangerous, so it can't be shared here.";

function positiveWholeNumber(raw: string | undefined): number | null {
  const value = (raw ?? "").trim();
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** NEW_ACCOUNT_HOURS: how long an account counts as new (default 24). */
export function newAccountHours(raw: string | undefined = process.env.NEW_ACCOUNT_HOURS): number {
  return positiveWholeNumber(raw) ?? DEFAULT_NEW_ACCOUNT_HOURS;
}

/** NEW_ACCOUNT_MAX_NEW_CONTACTS_PER_DAY: new conversation partners a new account may start (default 10). */
export function newAccountMaxNewContactsPerDay(
  raw: string | undefined = process.env.NEW_ACCOUNT_MAX_NEW_CONTACTS_PER_DAY,
): number {
  return positiveWholeNumber(raw) ?? DEFAULT_MAX_NEW_CONTACTS;
}

/** MAX_NEW_CONTACTS_PER_DAY: the same cap once the first day is over (default 40). */
export function maxNewContactsPerDay(
  raw: string | undefined = process.env.MAX_NEW_CONTACTS_PER_DAY,
): number {
  return positiveWholeNumber(raw) ?? DEFAULT_MAX_NEW_CONTACTS_LATER;
}

/** True while the account is younger than `hours`. Rows with no creation time are treated as old. */
export function isNewAccount(
  user: { createdAt: Date | string | null | undefined },
  now: Date = new Date(),
  hours: number = newAccountHours(),
): boolean {
  if (!user.createdAt) return false;
  const created = new Date(user.createdAt).getTime();
  if (!Number.isFinite(created)) return false;
  return now.getTime() - created < hours * 60 * 60 * 1000;
}

// Explicit schemes and www., or a bare domain whose last label is a common or
// spam-favoured TLD (a whitelist keeps "e.g.", "9.5" and "end.Next" out).
const TLDS = [
  "com", "net", "org", "io", "co", "me", "ly", "gg", "xyz", "app", "link", "info", "biz",
  "site", "online", "store", "shop", "top", "club", "live", "click", "tk", "ml", "ga", "cf",
  "ru", "cn", "in", "bd", "uk", "us", "de", "tv", "to", "cc", "ws", "su", "pw", "vip", "win",
  "bet", "cam", "chat", "dev", "page", "fun", "icu", "buzz", "life", "world", "today",
];
const LINK_RE = new RegExp(
  String.raw`(?:https?:\/\/|www\.)\S+` +
  String.raw`|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:${TLDS.join("|")})\b(?:\/\S*)?`,
  "i",
);

/** Every link in the text, as written. */
export function findLinks(text: string): string[] {
  return text.match(new RegExp(LINK_RE.source, "gi")) ?? [];
}

// Web endings that are also common words: "see you.in an hour" is a missing
// space. A plain "word.in" is taken for that; with a scheme, www., a path, a
// digit or hyphen in the name, or a further dot it is still a link.
const MISSING_SPACE = /^[a-z]+\.(?:in|me|to|us|de|today|life|live|world|fun)$/i;

/** Whether the text holds something a person could follow as a link. */
export function containsLink(text: string | null | undefined): boolean {
  if (!text) return false;
  return findLinks(text).some((link) => !MISSING_SPACE.test(link));
}

/**
 * Why this account may not share the link in this text, or null when it may
 * (or there is none). `isRegistered` is set only when an email is confirmed.
 */
export function linkRefusal(
  user: { createdAt: Date | string | null | undefined; isRegistered?: boolean | null },
  text: string | null | undefined,
): string | null {
  if (hasDangerousLink(text)) return DANGEROUS_LINK_MESSAGE;
  if (!containsLink(text)) return null;
  if (!user.isRegistered) return LINKS_NEED_EMAIL_MESSAGE;
  return isNewAccount(user) ? LINKS_NOT_YET_MESSAGE : null;
}

/** Whether two people have been chatting long enough for a link. `since`: when the second of them first wrote. */
export function chatOldEnoughForLinks(since: Date | null, now: Date = new Date()): boolean {
  return !!since && now.getTime() - since.getTime() >= LINK_CHAT_MINUTES * 60_000;
}

type Coords = { latitude: number | null | undefined; longitude: number | null | undefined };

function hasCoords(c: Coords): c is { latitude: number; longitude: number } {
  return typeof c.latitude === "number" && typeof c.longitude === "number";
}

function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Whether moving from `before` to `after` is a real location change: gaining
 * or dropping a location, or moving at least ~1 km. Repeats and GPS jitter are
 * not, so a client re-sending its position never uses up the hourly budget.
 */
export function isLocationChange(before: Coords, after: Coords): boolean {
  const had = hasCoords(before);
  const has = hasCoords(after);
  if (had !== has) return true;
  if (!had || !has) return false;
  return distanceKm(before as any, after as any) >= LOCATION_CHANGE_MIN_KM;
}
