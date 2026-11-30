import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { BADGE_NAMES } from '@shared/constants';
import { Seal } from '@/components/badges/Seal';

interface MyBadgeCategory {
  interest: string;
  answerCount: number;
  correctCount: number;
  accuracy: number; // 0..1
  duelsPlayed: number;
  lastQualifyingDuelAt: string;
  state: 'active' | 'dormant' | 'none';
}

interface MyBadgesResponse {
  thresholds: { minAnswers: number; minAccuracy: number; activeWindowDays: number };
  isRegistered: boolean;
  categories: MyBadgeCategory[];
}

/** One per-category progress card (Café Quotidien, element 3 of the badge
 *  design). Earned → crema-tinted with an ACTIVE stamp + success bar; dormant →
 *  DORMANT warn stamp + reactivation copy; in-progress → muted seal, display
 *  title, crema bar, and the remaining-answers / accuracy hint. */
function ProgressCard({ cat, minAnswers, minAccuracy }: { cat: MyBadgeCategory; minAnswers: number; minAccuracy: number }) {
  const name = (BADGE_NAMES as Record<string, string>)[cat.interest] ?? cat.interest;
  const accPct = Math.round(cat.accuracy * 100);
  const minAccPct = Math.round(minAccuracy * 100);
  const pct = Math.min(100, minAnswers > 0 ? Math.round((cat.answerCount / minAnswers) * 100) : 0);
  const earned = cat.state === 'active';
  const dormant = cat.state === 'dormant';
  const accMet = cat.accuracy >= minAccuracy;

  return (
    <div className={`rounded-xl border p-3.5 ${earned ? 'border-primary bg-accent' : 'border-border bg-card'}`}>
      <div className="mb-2.5 flex items-center gap-2.5">
        {earned || dormant ? (
          <span
            className={`inline-flex items-center gap-1.5 rounded-stamp border border-primary px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-primary ${
              dormant ? 'opacity-75' : ''
            }`}
          >
            <Seal size={12} dormant={dormant} />
            {name}
          </span>
        ) : (
          <>
            <Seal size={14} dormant />
            <span className="font-display text-base leading-none text-foreground">{name}</span>
          </>
        )}
        <span className="flex-1" />
        {earned && (
          <span className="rounded-stamp bg-primary px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-[0.1em] text-primary-foreground">
            Active
          </span>
        )}
        {dormant && (
          <span className="rounded-stamp border border-warn px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-[0.1em] text-warn">
            Dormant
          </span>
        )}
      </div>

      {dormant ? (
        <p className="text-[12.5px] leading-normal text-muted-foreground">
          Play a <b className="text-foreground">{cat.interest}</b> duel to reactivate <b className="text-foreground">{name}</b>.
        </p>
      ) : (
        <>
          <div className="mb-1.5 flex items-baseline gap-2">
            <span className="font-mono text-[11px] text-foreground">
              <span className="text-[13px]">{cat.answerCount}</span>/{minAnswers} answers
            </span>
            <span className="text-muted-foreground">·</span>
            <span className={`font-mono text-[11px] ${accMet ? 'text-success' : 'text-muted-foreground'}`}>{accPct}% accuracy</span>
            <span className="flex-1" />
            <span className="font-mono text-[10.5px] text-muted-foreground">{pct}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-border">
            <div className={`h-full ${earned ? 'bg-success' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
          </div>
          {!earned && (
            <div className="mt-1.5 font-mono text-[10px] tracking-[0.04em] text-muted-foreground">
              {minAnswers - cat.answerCount > 0
                ? `${minAnswers - cat.answerCount} more answers to earn · ${minAccPct}% accuracy floor`
                : `answer floor met · keep accuracy ≥ ${minAccPct}%`}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Own badge-progress section (Profile tab). Server is the sole authority on
 *  badge state — this only renders /api/me/badges. `onRegister` wires the
 *  unregistered banner's CTA (Profile tab opens the link-email modal). */
export function BadgeProgress({ onRegister }: { onRegister?: () => void }) {
  const { data } = useQuery({
    queryKey: ['/api/me/badges'],
    queryFn: async () => {
      const response = await apiRequest('GET', '/api/me/badges', undefined);
      return response.json() as Promise<MyBadgesResponse>;
    },
  });

  if (!data || data.categories.length === 0) return null;
  const { thresholds, isRegistered, categories } = data;
  const minAccPct = Math.round(thresholds.minAccuracy * 100);
  // Earned first, then by progress toward the answer floor.
  const order = { active: 0, none: 1, dormant: 2 } as const;
  const sorted = [...categories].sort((a, b) => order[a.state] - order[b.state] || b.answerCount - a.answerCount);

  return (
    <div className="space-y-3">
      <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— trivia badges ——</div>

      {!isRegistered && (
        <div className="flex items-center gap-3 rounded-xl border border-primary bg-accent px-3.5 py-3">
          <Seal size={18} />
          <p className="flex-1 text-[13px] leading-snug text-muted-foreground">
            <b className="text-foreground">Register to display earned badges.</b> Your progress is tracked — link an account to show it off.
          </p>
          {onRegister && (
            <button
              onClick={onRegister}
              className="flex-none rounded-md bg-primary px-3 py-2 text-[13px] text-primary-foreground hover:bg-crema-deep"
            >
              Register
            </button>
          )}
        </div>
      )}

      <div className="space-y-2.5">
        {sorted.map((c) => (
          <ProgressCard key={c.interest} cat={c} minAnswers={thresholds.minAnswers} minAccuracy={thresholds.minAccuracy} />
        ))}
      </div>

      <div className="flex items-center gap-2.5 pt-1">
        <span className="h-px flex-1 bg-border" />
        <span className="font-mono text-[10px] tracking-[0.1em] text-muted-foreground">
          earn at {thresholds.minAnswers} answers · keep ≥{minAccPct}% accuracy
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
