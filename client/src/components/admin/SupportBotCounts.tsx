import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '../ui/button';
import { apiRequest } from '@/lib/queryClient';
import { SHARE_FROM_QUESTIONS, describeSupportCounts, parseSupportCounts, type SupportCounts } from '@/lib/supportCounts';

type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'loaded'; counts: SupportCounts };

const label = 'font-mono text-[11px] uppercase leading-4 tracking-cap text-muted-foreground';
const figure = 'font-display text-[40px] font-semibold leading-[44px] tabular-nums text-foreground';
const tile = 'flex min-w-0 flex-[1_1_220px] flex-col gap-2 rounded-xl border border-border bg-card p-5';

/**
 * How often SupportBot was asked a question and how often it had no answer. Two totals
 * and the share; the questions themselves are not stored, so there is no list and no chart.
 * The numbers are read each time the tab is opened.
 */
export default function SupportBotCounts() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setState({ kind: 'loading' });
    (async () => {
      try {
        const response = await apiRequest('GET', '/api/admin/support/question-counts');
        const counts = parseSupportCounts(await response.json());
        if (current) setState(counts ? { kind: 'loaded', counts } : { kind: 'failed' });
      } catch {
        if (current) setState({ kind: 'failed' });
      }
    })();
    return () => { current = false; };
  }, [attempt]);

  const view = state.kind === 'loaded' ? describeSupportCounts(state.counts) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="space-y-1.5">
          <p className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">
            —— supportbot ——
          </p>
          <h2 className="font-display text-2xl font-medium leading-none text-foreground">SupportBot</h2>
        </div>
        {view?.since && <p className={label}>Counting since {view.since}</p>}
      </div>

      {view && !view.empty && (
        <div className="flex flex-wrap gap-3">
          <div className={tile}>
            <p className={label}>Questions asked</p>
            <p className={figure}>{view.asked}</p>
          </div>
          <div className={tile}>
            <p className={label}>Without an answer</p>
            <p className={figure}>{view.unanswered}</p>
          </div>
          <div className={tile}>
            <p className={label}>Share without an answer</p>
            {view.share
              ? <p className={figure}>{view.share}</p>
              : <p className="flex min-h-[44px] items-center text-sm text-muted-foreground">Shown from {SHARE_FROM_QUESTIONS} questions</p>}
          </div>
        </div>
      )}

      {view?.highShare && (
        <div role="note" className="flex items-start gap-2.5 rounded-lg border border-warn bg-warn/10 p-3">
          <AlertTriangle className="mt-px h-[18px] w-[18px] flex-none text-warn-text" aria-hidden="true" />
          <p className="text-sm leading-5 text-foreground">
            <span className="font-medium">Many questions go unanswered.</span>{' '}
            A quarter or more had no answer, so the stored answers miss what people ask.
          </p>
        </div>
      )}

      {view?.empty && (
        <div className="rounded-xl border border-border bg-card px-4 py-12 text-center">
          <p className="font-display text-lg text-foreground">All quiet here</p>
          <p className="mt-1 font-mono text-xs uppercase tracking-cap text-muted-foreground">
            No questions counted yet
          </p>
        </div>
      )}

      {state.kind === 'loading' && (
        <div className="py-10 text-center font-mono text-xs uppercase tracking-cap text-muted-foreground">
          Loading…
        </div>
      )}

      {state.kind === 'failed' && (
        <div className="flex flex-col items-center gap-1 rounded-xl border border-border bg-card px-4 py-10 text-center">
          <p className="font-display text-lg text-foreground">Could not load the numbers</p>
          <p className="font-mono text-xs uppercase tracking-cap text-muted-foreground">
            The counting itself is not affected
          </p>
          <Button variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}

      {view && (
        <p className="max-w-[720px] text-[13px] leading-5 text-muted-foreground">
          A question is any message to SupportBot that is not a command, a bug report or a
          feature request. The questions themselves, and who asked them, are not stored.
        </p>
      )}
    </div>
  );
}
