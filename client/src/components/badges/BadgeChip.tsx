import { BADGE_NAMES } from '@shared/constants';
import { Seal } from './Seal';

/** Compact public badge chip (Café Quotidien). `interest` is the API key (e.g.
 *  'Technology'); the display name comes from BADGE_NAMES. Renders nothing for
 *  unknown/absent interests. `badgeCount` is the holder's total active badges;
 *  the chip shows the primary plus a "+N" overflow for the rest. `size="sm"`
 *  for dense one-line rows (active-users row, chat header). Text-first with a
 *  secondary seal glyph; truncates, never wraps. */
export function BadgeChip({
  interest,
  badgeCount = 1,
  size = 'md',
}: {
  interest?: string | null;
  badgeCount?: number;
  size?: 'sm' | 'md';
}) {
  if (!interest) return null;
  const name = (BADGE_NAMES as Record<string, string>)[interest];
  if (!name) return null;
  const extra = badgeCount - 1;
  const sm = size === 'sm';
  return (
    <span
      className={`inline-flex flex-none items-center overflow-hidden rounded-stamp border border-primary font-mono uppercase tracking-[0.06em] text-primary ${
        sm ? 'max-w-[130px] gap-1 px-1.5 py-px text-[9px]' : 'max-w-[170px] gap-1.5 px-[7px] py-0.5 text-[10px]'
      }`}
    >
      <Seal size={sm ? 10 : 11} />
      <span className="min-w-0 truncate">{name}</span>
      {extra > 0 && <span className="flex-none text-muted-foreground">+{extra}</span>}
    </span>
  );
}
