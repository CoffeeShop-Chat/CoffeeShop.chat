/**
 * The SupportBot question counts as the admin panel shows them. The server keeps two totals
 * and the day counting began (`server/supportCounts.ts`); no question and no account is
 * stored there, so nothing here can show one.
 */
export type SupportCounts = { asked: number; unanswered: number; since: string | null };

/** Below this many questions a share says little (1 of 3 is 33%), so none is shown. */
export const SHARE_FROM_QUESTIONS = 20;
/** From this share without an answer on, the tab says that the stored answers miss what people ask. */
export const HIGH_SHARE_PERCENT = 25;

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** What the server sent, or null when it is not two whole numbers of zero or more. */
export function parseSupportCounts(data: unknown): SupportCounts | null {
  if (typeof data !== "object" || data === null) return null;
  const { asked, unanswered, since } = data as Record<string, unknown>;
  if (!isCount(asked) || !isCount(unanswered)) return null;
  return { asked, unanswered: Math.min(unanswered, asked), since: typeof since === "string" ? since : null };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2027-01-07" becomes "7 January 2027"; null for anything that is not a real day. */
function dayInWords(day: string | null): string | null {
  const parts = day ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (!parts) return null;
  const [year, month, date] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const real = new Date(Date.UTC(year, month - 1, date));
  if (real.getUTCFullYear() !== year || real.getUTCMonth() !== month - 1 || real.getUTCDate() !== date) return null;
  return `${date} ${MONTHS[month - 1]} ${year}`;
}

export type SupportCountsView = {
  /** Nothing was counted yet. */
  empty: boolean;
  asked: string;
  unanswered: string;
  /** The share without an answer as a whole percentage; null while there are too few questions. */
  share: string | null;
  highShare: boolean;
  /** The day counting began, in words; null while nothing was counted or the day is unknown. */
  since: string | null;
};

export function describeSupportCounts({ asked, unanswered, since }: SupportCounts): SupportCountsView {
  const percent = asked > 0 ? Math.round((unanswered / asked) * 100) : 0;
  const shown = asked >= SHARE_FROM_QUESTIONS;
  return {
    empty: asked === 0,
    asked: asked.toLocaleString("en-US"),
    unanswered: unanswered.toLocaleString("en-US"),
    share: shown ? `${percent}%` : null,
    highShare: shown && percent >= HIGH_SHARE_PERCENT,
    since: asked > 0 ? dayInWords(since) : null,
  };
}
