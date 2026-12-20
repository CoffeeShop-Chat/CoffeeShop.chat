/**
 * Word lists for the automatic content flagger (server/contentFlagger.ts).
 *
 * OPERATORS: edit these lists to tune what is flagged. A flag only files a
 * report into the admin Reports queue for a human to look at — it never hides,
 * restricts or bans anything — so a list that flags a little too much costs
 * review time, not users.
 *
 * Rules for entries:
 *  - lower case, written the way people type them (English, Banglish in Latin
 *    letters, or Bangla script without zero-width joiners);
 *  - matched as whole words or phrases after normalisation (lower case, zero-
 *    width characters removed, basic leetspeak folded: 0→o 1→i 3→e 4→a 5→s 7→t
 *    @→a $→s), so "nud3$" matches "nudes";
 *  - Bangla script entries are matched as substrings (word boundaries do not
 *    work for Bengali letters in JavaScript regular expressions).
 *
 * Kept deliberately short and conservative. Bangla/Banglish coverage is modest
 * and should be reviewed by a native speaker before relying on it.
 */

/** Terms that on their own point to child sexual abuse/exploitation material. */
export const CSAE_INDICATOR_TERMS: string[] = [
  "jailbait", "preteen", "pre teen", "child porn", "kiddie porn", "pedo", "paedo",
  "pedophile", "paedophile", "loli", "lolicon", "shotacon", "underage nudes", "cp links",
];

/**
 * Words that say a person is a minor. Only flag as csae TOGETHER with a sexual
 * term (see SEXUAL_TERMS); on their own they are ordinary ("class 10 exam").
 * Numeric ages under 18 are detected by pattern in contentFlagger.ts.
 */
export const MINOR_TERMS: string[] = [
  "underage", "under age", "minor", "schoolgirl", "school girl", "schoolboy", "school boy",
  "middle school", "high school girl", "teen girl", "young girl", "little girl",
  "choto meye", "school er meye", "kishori",
  "স্কুলের মেয়ে", "কিশোরী",
];

/** Sexual words, used for csae (with a minor marker) and as solicitation context. */
export const SEXUAL_TERMS: string[] = [
  "sex", "sexy", "horny", "nude", "nudes", "naked", "boobs", "dick", "pussy", "porn",
  "sexting", "hot pic", "hot pics", "bra pic", "choda", "chuda", "chodachudi", "nongta", "nangta",
  "সেক্স", "চোদা", "নগ্ন", "ন্যাংটা",
];

/** Phrases that ask for sexual content or sexual services. */
export const SOLICITATION_PHRASES: string[] = [
  "send nudes", "send nude", "send pics", "nudes pls", "nude dao", "nude pathao", "pic pathao",
  "sex chat", "sexchat", "video sex", "sex video call", "hookup", "hook up tonight",
  "paid sex", "escort", "escort service", "call girl", "body massage", "sugar daddy", "sugar baby",
  "sex korbe", "sex korbo", "rate koto", "full service",
  "সেক্স চ্যাট", "কল গার্ল",
];

/** Platforms people move a conversation to, away from moderation. */
export const OFFPLATFORM_TERMS: string[] = [
  "whatsapp", "whats app", "watsapp", "telegram", "snapchat", "snap me", "add me on snap",
  "add me on insta", "dm me on insta", "insta id", "imo number", "imo te", "kik me", "signal app",
  "wa.me", "t.me", "হোয়াটসঅ্যাপ", "টেলিগ্রাম",
];

/** Common money and crypto scams (with Bangladesh mobile-money variants). */
export const SCAM_PHRASES: string[] = [
  "double your money", "investment opportunity", "guaranteed profit", "daily profit", "earn daily",
  "forex signal", "binary option", "crypto investment", "usdt", "bitcoin investment", "btc investment",
  "gift card", "giftcard", "free recharge", "lottery winner", "you have won", "claim your prize",
  "bkash number", "bkash koro", "bkash pathao", "nagad number", "nagad pathao", "send money first",
  "taka pathao", "advance payment",
];

/** A short list of slurs and threats. */
export const SLUR_TERMS: string[] = [
  "kys", "kill yourself", "go die", "faggot", "nigger", "retard",
  "khanki", "magi", "beshya", "bessa", "kuttar bachcha", "kuttar bacha", "shuorer bacha", "haramjada",
  "খানকি", "মাগি", "বেশ্যা", "কুত্তার বাচ্চা", "শুয়োরের বাচ্চা", "হারামজাদা",
];

/** Domains that never count as a "link" (the service's own). */
export const ALLOWED_LINK_DOMAINS: string[] = ["coffeeshop.chat"];
