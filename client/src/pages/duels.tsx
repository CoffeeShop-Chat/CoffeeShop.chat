import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, ArrowRight, Dices, HelpCircle, RefreshCw, Check, X } from "lucide-react";
import { useUser } from "@/contexts/UserContext";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import {
  duelApi,
  type DuelQuestion,
  type DuelResult,
  type MyStats,
  type EnrichedDuel,
} from "@/lib/duelApi";
import { StampAvatar } from "@/components/duels/StampAvatar";
import { duelRowSummary } from "@/lib/duelRow";
import { foldFinished, splitDuels } from "@/lib/duelSections";
import { expiresInLabel } from "@/lib/duelExpiry";
import { CountdownRing } from "@/components/duels/CountdownRing";
import { VersusBlock } from "@/components/duels/VersusBlock";
import { AddFriend } from "@/components/friends/AddFriend";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type Phase = "hub" | "challenge" | "finding" | "playing" | "result";
type Feedback =
  | { kind: "correct"; points: number; basePoints: number; speedBonus: number; secondsLeft: number }
  | { kind: "incorrect"; correctAnswer: string }
  | { kind: "timeout"; correctAnswer: string }
  | null;

const FEEDBACK_MS = 1400;

// ── tiny shared bits ────────────────────────────────────────────────────────
function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">
      —— {children} ——
    </div>
  );
}

function MonoCap({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground", className)}>
      {children}
    </span>
  );
}

function SectionHead({ label, trailing }: { label: string; trailing?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 mb-3">
      <MonoCap>{label}</MonoCap>
      <span className="flex-1 h-px bg-border" />
      {trailing}
    </div>
  );
}

function PrimaryButton({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-2.5 rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground transition-transform",
        "hover:bg-crema-deep hover:-translate-y-px active:translate-y-0 active:bg-crema-deep",
        "disabled:opacity-50 disabled:pointer-events-none",
        className,
      )}
    >
      {children}
    </button>
  );
}

function GhostButton({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-md border border-border bg-transparent px-4 py-3 font-medium text-foreground",
        "hover:bg-accent hover:text-accent-foreground hover:border-transparent active:bg-accent disabled:opacity-50 disabled:pointer-events-none",
        className,
      )}
    >
      {children}
    </button>
  );
}

function StatusChip({ uiStatus }: { uiStatus: EnrichedDuel["uiStatus"] }) {
  const map: Record<EnrichedDuel["uiStatus"], { text: string; cls: string; dot?: string }> = {
    "your-turn": { text: "Your turn", cls: "bg-primary text-primary-foreground border-transparent" },
    waiting: { text: "Waiting", cls: "text-muted-foreground", dot: "bg-muted-foreground" },
    won: { text: "You won", cls: "text-success", dot: "bg-success" },
    lost: { text: "You lost", cls: "text-muted-foreground", dot: "bg-muted-foreground" },
    draw: { text: "Draw", cls: "text-warn", dot: "bg-warn" },
    expired: { text: "Expired", cls: "text-muted-foreground", dot: "bg-muted-foreground" },
  };
  const s = map[uiStatus];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-stamp border border-border px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-cap",
        s.cls,
      )}
    >
      {s.dot && <span className={cn("w-1.5 h-1.5 rounded-full", s.dot)} />}
      {s.text}
    </span>
  );
}

// ── feedback bar shown after each answer ─────────────────────────────────────
function FeedbackBar({ fb }: { fb: NonNullable<Feedback> }) {
  if (fb.kind === "correct") {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-success bg-success/10 px-3.5 py-3">
        <span className="rounded-stamp bg-success px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-cap text-crema-text-foreground">
          Correct
        </span>
        <span className="flex-1 font-mono text-[10.5px] text-muted-foreground">
          {fb.basePoints} base + {fb.speedBonus} speed bonus · {fb.secondsLeft}s left
        </span>
        <span className="font-display text-2xl leading-none text-success">+{fb.points} pts</span>
      </div>
    );
  }
  const stamp = fb.kind === "timeout" ? "Time's up" : "Not quite";
  const sub = fb.kind === "timeout" ? `ran out — answer was ${fb.correctAnswer}` : `the answer was ${fb.correctAnswer}`;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-destructive bg-destructive/[0.08] px-3.5 py-3">
      <span className="rounded-stamp bg-destructive px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-cap text-destructive-foreground">
        {stamp}
      </span>
      <span className="flex-1 font-mono text-[10.5px] text-muted-foreground">{sub}</span>
      <span className="font-display text-2xl leading-none text-muted-foreground">+0 pts</span>
    </div>
  );
}

function Rec({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <div className="text-center">
      <div className={cn("font-display text-2xl leading-none tabular-nums", tone)}>{n}</div>
      <MonoCap className="text-[9px]">{label}</MonoCap>
    </div>
  );
}

function DuelRow({ d, onPlay }: { d: EnrichedDuel; onPlay: (d: EnrichedDuel) => void }) {
  const name = d.isBotOpponent ? "DuelBot" : d.opponentUsername ?? "Opponent";
  return (
    <div className="flex items-center gap-3 px-3.5 py-3.5 min-h-[44px]">
      <StampAvatar name={name} isBot={d.isBotOpponent} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-display text-[17px] leading-none truncate text-foreground">{name}</span>
          {d.isBotOpponent && (
            <span className="rounded-stamp border border-primary px-1.5 py-px font-mono text-[8.5px] uppercase tracking-cap text-crema-text">
              BOT
            </span>
          )}
        </div>
        <div className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground tabular-nums">
          {duelRowSummary(d)}
        </div>
      </div>
      {d.uiStatus === "your-turn" ? (
        <PrimaryButton
          className="px-3 py-2 text-[13px]"
          onClick={() => onPlay(d)}
        >
          Play
        </PrimaryButton>
      ) : (
        <StatusChip uiStatus={d.uiStatus} />
      )}
    </div>
  );
}

function Mark({ ok, points }: { ok: boolean; points: number }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <span
        className={cn(
          "grid place-items-center w-6 h-6 rounded-md text-[13px]",
          ok ? "bg-success text-primary-foreground" : "bg-muted text-muted-foreground",
        )}
      >
        {ok ? <Check size={13} /> : <X size={13} />}
      </span>
      <span className="font-mono text-[9px] text-muted-foreground tabular-nums">{points}</span>
    </div>
  );
}

export default function Duels() {
  const { user } = useUser();
  const [, navigate] = useLocation();
  const [phase, setPhase] = useState<Phase>("hub");
  const [stats, setStats] = useState<MyStats | null>(null);
  const [duels, setDuels] = useState<EnrichedDuel[]>([]);
  // "Finished" shows its five newest until asked for the rest.
  const [showAllFinished, setShowAllFinished] = useState(false);
  // Pending incoming challenge being previewed before the recipient accepts.
  const [challenge, setChallenge] = useState<{ opponentScore: number | null; yourRating: number | null; oppRating: number | null; youChallenged?: boolean } | null>(null);
  const [duelId, setDuelId] = useState<string | null>(null);
  // The duel's real expiry (server window DUEL_TURN_WINDOW_HOURS), for "expires in …".
  const [duelExpiresAt, setDuelExpiresAt] = useState<string | null>(null);
  const [isBotOpponent, setIsBotOpponent] = useState(false);
  const [q, setQ] = useState<DuelQuestion | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [myScore, setMyScore] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [result, setResult] = useState<DuelResult | null>(null);
  const [showSaveRank, setShowSaveRank] = useState(false);
  const [oppName, setOppName] = useState<string>("DuelBot");
  const activeQuestion = useRef<DuelQuestion | null>(null);
  const [retryChoice, setRetryChoice] = useState<string | null>(null);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const runGeneration = useRef(0);

  function stopRun() {
    runGeneration.current++;
    activeQuestion.current = null;
    if (tick.current) clearInterval(tick.current);
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }

  function later(fn: () => void, ms: number) {
    const id = setTimeout(fn, ms);
    timers.current.push(id);
    return id;
  }

  function refreshStats() {
    duelApi.stats().then(r => setStats(r.stats)).catch(() => {});
  }
  function refreshList() {
    duelApi.list().then(r => setDuels(r.duels)).catch(() => {});
  }

  useEffect(() => {
    refreshStats();
    refreshList();
    return () => {
      stopRun();
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // "Find a duel" matches a person (DuelBot only if nobody is found);
  // "Play DuelBot" must never send a rated challenge to a stranger, so it
  // forces a bot duel (found by a live-site test, 2026-12-16).
  async function startDuel(opts: { vsBot?: boolean } = {}) {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    setPhase("finding"); setMyScore(0); setResult(null); setFeedback(null);
    const r = await duelApi.create(opts.vsBot ? { vsBot: true } : { allowBot: true });
    setDuelId(r.duel.id);
    setDuelExpiresAt(r.duel.expiresAt ?? null);
    setIsBotOpponent(r.duel.isBotOpponent);
    setOppName(r.duel.isBotOpponent ? "DuelBot" : r.opponentUsername ?? "Opponent");
    // brief "finding" beat, then into gameplay
    later(() => { void loadNext(r.duel.id); }, 900);
  }

  async function resumeDuel(id: string, bot: boolean, opponent: string | null) {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    setDuelId(id);
    setDuelExpiresAt(duels.find(x => x.id === id)?.expiresAt ?? null);
    setIsBotOpponent(bot);
    setOppName(bot ? "DuelBot" : opponent ?? "Opponent");
    setMyScore(0); setResult(null); setFeedback(null);
    await loadNext(id);
  }

  // Preview an incoming human duel as a challenge before the recipient commits.
  // Bot duels skip this and resume straight into gameplay.
  async function openChallenge(d: EnrichedDuel) {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    setDuelId(d.id);
    setDuelExpiresAt(d.expiresAt);
    setIsBotOpponent(false);
    setOppName(d.opponentUsername ?? "Opponent");
    setChallenge({ opponentScore: d.opponentScore, yourRating: null, oppRating: null, youChallenged: d.youChallenged });
    setPhase("challenge");
    try {
      const { detail } = await duelApi.detail(d.id);
      setChallenge({ opponentScore: d.opponentScore, yourRating: detail.you.rating, oppRating: detail.opponent?.rating ?? null, youChallenged: d.youChallenged });
    } catch { /* ratings are best-effort decoration */ }
  }

  async function loadNext(id: string) {
    const generation = runGeneration.current;
    const r = await duelApi.next(id);
    if (generation !== runGeneration.current) return;
    if (!r.question) { await finish(); return; }
    const question = r.question;
    setQ(question);
    setSelected(null);
    setFeedback(null);
    activeQuestion.current = question;
    setRetryChoice(null);
    const timeLeft = question.remainingMs ?? question.timerMs;
    setRemaining(timeLeft);
    setPhase("playing");
    if (tick.current) clearInterval(tick.current);
    const startedAt = Date.now();
    tick.current = setInterval(() => {
      const left = timeLeft - (Date.now() - startedAt);
      setRemaining(Math.max(0, left));
      if (left <= 0) { clearInterval(tick.current!); void answer(id, question, "__timeout__"); }
    }, 100);
  }

  async function answer(id: string, question: DuelQuestion, choice: string) {
    // The timer callback may close over the preceding question's React state.
    if (activeQuestion.current !== question) return;
    activeQuestion.current = null;
    if (tick.current) clearInterval(tick.current);
    setSelected(choice);
    setRetryChoice(null);
    const generation = runGeneration.current;
    const r = await duelApi.answer(id, question.questionId, choice).catch(() => null);
    if (generation !== runGeneration.current) return;
    if (!r) {
      activeQuestion.current = question;
      setRetryChoice(choice);
      return;
    }
    if (r.accepted && r.isCorrect) setMyScore(s => s + r.pointsAwarded);

    // The server returns the correct answer for the just-answered (now locked)
    // question, so the feedback bar can name it immediately.
    if (r.isCorrect) setFeedback({ kind: "correct", points: r.pointsAwarded, basePoints: r.basePoints, speedBonus: r.speedBonus, secondsLeft: r.secondsLeft });
    else if (r.timedOut || choice === "__timeout__") setFeedback({ kind: "timeout", correctAnswer: r.correctAnswer });
    else setFeedback({ kind: "incorrect", correctAnswer: r.correctAnswer });

    later(() => {
      if (r.runComplete) { void finish(); return; }
      void loadNext(id);
    }, FEEDBACK_MS);
  }

  async function finish() {
    if (tick.current) clearInterval(tick.current);
    setResult(null);
    setFeedback(null);
    setPhase("result");
    refreshStats();
    refreshList();
  }

  function startResultPolling(id: string) {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const r = await duelApi.result(id);
        setResult(r.result);
        if (r.result.ready) {
          clearInterval(pollRef.current!);
          pollRef.current = null;
          refreshStats();
          refreshList();
        }
      } catch {
        // ignore transient errors, keep polling
      }
    }, 1500);
  }

  useEffect(() => {
    if (phase === "result" && duelId) {
      startResultPolling(duelId);
    } else if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, [phase, duelId]);

  // Offer save-rank once a result is in for an anonymous player with a record.
  useEffect(() => {
    if (
      phase === "result" &&
      result?.ready &&
      user &&
      !user.isRegistered &&
      stats &&
      stats.totalDuels > 0
    ) {
      setShowSaveRank(true);
    }
  }, [phase, result?.ready, user, stats]);

  if (!user) return <div className="p-6 text-foreground">Please open the app to play.</div>;

  const youName = user.username ?? "You";

  // ── HUB ────────────────────────────────────────────────────────────────────
  function Hub() {
    const { inPlay, finished } = splitDuels(duels);
    const finishedShown = foldFinished(finished, showAllFinished);
    const playRow = (d: EnrichedDuel) => d.isBotOpponent ? resumeDuel(d.id, true, d.opponentUsername) : openChallenge(d);
    return (
      <>
        <div className="flex items-center justify-end mb-5">
          <Popover>
            <PopoverTrigger asChild>
              <button
                aria-label="how it works"
                className="rounded-stamp border border-border px-2.5 py-2 text-muted-foreground hover:text-foreground hover:border-muted-foreground"
              >
                <HelpCircle size={14} />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">—— how duels work ——</div>
              <p className="text-[13px] leading-relaxed text-muted-foreground">
                Both players answer the same questions. Correct answers earn a small speed bonus.
                Web duels are casual. Only duels played entirely on verified mobile apps by both players
                can change ratings or earn Beans.
              </p>
            </PopoverContent>
          </Popover>
        </div>

        <Eyebrow>trivia duels</Eyebrow>
        <h1 className="font-display text-[34px] leading-none mt-1.5 mb-4 text-foreground">The duelling table.</h1>

        {/* rating + record card */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-[18px] shadow-paper-1 mb-4">
          <div className="flex items-end gap-3.5">
            <div className="flex-1">
              <MonoCap>your rating</MonoCap>
              <div className="font-display text-6xl leading-none tabular-nums text-foreground mt-1">
                {stats?.glickoRating ?? "—"}
              </div>
            </div>
            <div className="text-right">
              <div className="flex gap-2.5 justify-end">
                <Rec n={stats?.wins ?? 0} label="W" tone="text-success" />
                <Rec n={stats?.losses ?? 0} label="L" tone="text-muted-foreground" />
                <Rec n={stats?.draws ?? 0} label="D" tone="text-foreground" />
              </div>
              <span className="inline-flex items-center gap-1.5 mt-2.5 rounded-stamp bg-primary px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-cap text-crema-text-foreground">
                <Dices size={11} />
                {stats && stats.currentWinStreak > 0 ? `${stats.currentWinStreak} win streak` : "no streak yet"}
              </span>
            </div>
          </div>
        </div>

        <PrimaryButton className="w-full mb-5" onClick={() => startDuel()}>
          <span className="font-display text-lg">Find a duel</span>
          <span className="ml-auto font-mono text-[11px] tracking-[0.1em] opacity-85">Casual →</span>
        </PrimaryButton>

        {/* Practice stays within reach once the list has duels: the only
            "Play DuelBot" button used to be inside the empty state below. */}
        {duels.length > 0 && (
          <GhostButton data-testid="duels-play-bot" className="w-full -mt-2 mb-5" onClick={() => startDuel({ vsBot: true })}>
            Play DuelBot
          </GhostButton>
        )}

        {duels.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-5 py-9 text-center">
            <div className="mx-auto mb-3.5 w-16 h-16 rounded-2xl border border-dashed border-border grid place-items-center text-muted-foreground">
              <Dices size={26} />
            </div>
            <div className="font-display text-2xl mb-2 text-foreground">No duels yet.</div>
            <p className="text-sm text-muted-foreground max-w-[260px] mx-auto mb-4">
              Take on DuelBot for practice, or challenge someone from the Active tab.
            </p>
            <GhostButton data-testid="duels-play-bot" onClick={() => startDuel({ vsBot: true })}>Play DuelBot</GhostButton>
          </div>
        ) : (
          <>
            {/* An empty section is left out, heading and all. */}
            {inPlay.length > 0 && (
              <section data-testid="duels-in-play" className="mb-[22px]">
                <SectionHead
                  label="in play"
                  trailing={<span className="font-mono text-[11px] text-muted-foreground">{inPlay.length}</span>}
                />
                <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border">
                  {inPlay.map(d => <DuelRow key={d.id} d={d} onPlay={playRow} />)}
                </div>
              </section>
            )}
            {finished.length > 0 && (
              <section data-testid="duels-finished">
                <SectionHead
                  label="finished"
                  trailing={<span className="font-mono text-[11px] text-muted-foreground">{finished.length}</span>}
                />
                <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border">
                  {finishedShown.rows.map(d => <DuelRow key={d.id} d={d} onPlay={playRow} />)}
                  {finishedShown.hiddenTotal !== null && (
                    <button
                      type="button"
                      data-testid="duels-show-all"
                      onClick={() => setShowAllFinished(true)}
                      className="block w-full min-h-[48px] font-mono text-[11px] uppercase tracking-cap text-crema-text hover:bg-accent hover:text-accent-foreground"
                    >
                      Show all {finishedShown.hiddenTotal}
                    </button>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </>
    );
  }

  // ── FINDING ──────────────────────────────────────────────────────────────
  function Finding() {
    return (
      <div className="flex flex-col items-center text-center pt-12">
        <div className="relative mb-5">
          <div className="absolute -inset-3.5 rounded-3xl border border-dashed border-border" />
          <StampAvatar name={oppName} isBot={isBotOpponent} size="lg" />
        </div>
        {isBotOpponent && (
          <span className="mb-3 rounded-stamp border border-primary px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-cap text-crema-text">
            BOT · PRACTICE
          </span>
        )}
        <Eyebrow>{isBotOpponent ? "no one around" : "matchmaking"}</Eyebrow>
        <h1 className="font-display text-[34px] leading-none mt-2 mb-3 text-foreground">
          {isBotOpponent ? "Playing DuelBot." : "Found an opponent."}
        </h1>
        <p className="text-[15px] leading-relaxed text-muted-foreground max-w-[320px]">
          {isBotOpponent
            ? "Nobody's free in your radius right now, so you're up against DuelBot. Practice run — your rating won't change."
            : "Casual duel. No rating change or Beans."}
        </p>
        <div className="flex items-center gap-3 my-6">
          <StampAvatar name={youName} size="sm" />
          <span className="font-display text-lg text-muted-foreground">vs</span>
          <StampAvatar name={oppName} isBot={isBotOpponent} size="sm" />
        </div>
        <div className="font-mono text-[10.5px] tracking-[0.1em] text-muted-foreground">setting the table…</div>
      </div>
    );
  }

  // ── GAMEPLAY ───────────────────────────────────────────────────────────────
  function Gameplay() {
    if (!q) return null;
    const total = q.total;
    const filled = q.index; // questions already answered
    return (
      <div className="flex flex-col gap-4">
        {/* top bar */}
        <header className="-mx-6 px-6 pb-3 border-b border-border">
          <div className="flex items-center gap-2.5">
            <button
              aria-label="Leave duel"
              className="rounded-stamp border border-border px-2 py-2 text-muted-foreground hover:text-foreground"
              onClick={() => { stopRun(); setPhase("hub"); refreshList(); }}
            >
              <X size={13} />
            </button>
            <div className="flex gap-1 flex-1">
              {Array.from({ length: total }).map((_, i) => (
                <span
                  key={i}
                  className={cn(
                    "flex-1 h-1 rounded-full",
                    i < filled ? "bg-primary" : i === filled ? "bg-muted-foreground" : "bg-border",
                  )}
                />
              ))}
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">Q {q.index + 1}/{total}</span>
          </div>
          <div className="flex items-center gap-2 mt-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-card border border-border px-2 py-1 font-mono text-[10.5px] text-muted-foreground">
              <span className={cn("w-1.5 h-1.5 rounded-full", isBotOpponent ? "bg-muted-foreground" : "bg-success")} />
              {isBotOpponent ? "practice · DuelBot" : `casual · ${oppName}`}
            </span>
            <span className="flex-1" />
            <MonoCap>score</MonoCap>
            <span className="font-display text-[22px] leading-none tabular-nums text-primary">{myScore}</span>
          </div>
        </header>

        {/* countdown ring */}
        <div className="flex justify-center mt-1 mb-2">
          <CountdownRing remainingMs={remaining} totalMs={q.timerMs} />
        </div>

        {/* question ticket */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-[18px] shadow-paper-1">
          <div className="flex items-center gap-2 mb-2">
            <span className="rounded-stamp bg-primary px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-cap text-crema-text-foreground">
              Question №{String(q.index + 1).padStart(2, "0")}
            </span>
            <span className="flex-1" />
            <span className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">
              {q.difficulty} · {q.interest}
            </span>
          </div>
          <div className="font-display text-[22px] leading-snug text-foreground">{q.question}</div>
          <div className="border-t border-dashed border-border mt-3.5 pt-3.5 flex flex-col gap-1.5">
            {q.options.map((opt, i) => {
              const picked = selected === opt;
              const locked = selected !== null || feedback !== null;
              // Once a verdict is in, reveal the answer inline: the correct option
              // goes green-with-check, a wrong pick goes red-with-X, the rest dim.
              const revealed = feedback !== null;
              const correctOpt = feedback ? (feedback.kind === "correct" ? selected : feedback.correctAnswer) : null;
              const isCorrect = revealed && opt === correctOpt;
              const isWrongPick = revealed && picked && !isCorrect;
              return (
                <button
                  key={opt}
                  data-testid={`duel-option-${i}`}
                  disabled={locked}
                  onClick={() => answer(duelId!, q, opt)}
                  className={cn(
                    "flex items-center gap-3 rounded-[10px] border bg-card px-3 py-3 text-left min-h-[44px] transition-colors",
                    !revealed && picked && "border-primary bg-accent",
                    !revealed && !picked && "border-border hover:border-muted-foreground",
                    isCorrect && "border-success bg-success/10",
                    isWrongPick && "border-destructive bg-destructive/10",
                    revealed && !isCorrect && !isWrongPick && "border-border opacity-55",
                  )}
                >
                  <span className={cn(
                    "grid place-items-center w-6 h-6 rounded-md font-mono text-[12px]",
                    isCorrect ? "bg-success text-primary-foreground"
                      : isWrongPick ? "bg-destructive text-primary-foreground"
                      : "bg-secondary text-secondary-foreground",
                  )}>
                    {i + 1}
                  </span>
                  <span className="flex-1 text-foreground">{opt}</span>
                  {isCorrect && <Check className="h-4 w-4 flex-none text-success" strokeWidth={2.4} />}
                  {isWrongPick && <X className="h-4 w-4 flex-none text-destructive" strokeWidth={2.4} />}
                </button>
              );
            })}
          </div>
        </div>

        {/* feedback bar / hint */}
        {retryChoice !== null ? (
          <div role="alert" className="text-center text-sm">
            Couldn’t confirm your answer.{" "}
            <button className="underline" onClick={() => void answer(duelId!, q, retryChoice)}>Retry</button>
          </div>
        ) : feedback ? (
          <FeedbackBar fb={feedback} />
        ) : (
          <div className="font-mono text-[10.5px] tracking-[0.1em] text-muted-foreground text-center py-1">
            correct answers earn a speed bonus
          </div>
        )}
      </div>
    );
  }

  // ── WAITING (async, run in but result not ready) ────────────────────────────
  function Waiting() {
    const opp = result?.opponentUsername ?? oppName;
    return (
      <div className="flex flex-col items-center text-center pt-10">
        <div className="relative mb-5">
          <div className="absolute -inset-3.5 rounded-3xl border border-dashed border-border" />
          <StampAvatar name={opp} size="lg" />
        </div>
        <span className="mb-3 rounded-stamp border border-border px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground">
          ASYNC · YOUR RUN IS IN
        </span>
        <Eyebrow>hold the table</Eyebrow>
        <h1 className="font-display text-[34px] leading-none mt-2 mb-3 text-foreground">Nicely played.</h1>
        <p className="text-[15px] leading-relaxed text-muted-foreground max-w-[320px] mb-5">
          Your run's in — <b className="text-foreground">{myScore} pts</b>. Waiting for{" "}
          <b className="text-foreground">{opp}</b> to finish. We'll ping you the second they finish.
        </p>
        <div className="w-full rounded-xl border border-border bg-card p-3.5 mb-5">
          <div className="flex items-center gap-2.5">
            <MonoCap>your run</MonoCap>
            <span className="flex-1 h-px bg-border" />
            <span className="font-display text-[22px] leading-none tabular-nums text-primary">{myScore}</span>
          </div>
        </div>
        <GhostButton className="w-full max-w-[300px]" onClick={() => { setPhase("hub"); refreshList(); }}>
          Back to Duels
        </GhostButton>
        {expiresInLabel(duelExpiresAt) && (
          <div className="font-mono text-[10.5px] tracking-[0.1em] text-muted-foreground mt-3.5">
            challenge {expiresInLabel(duelExpiresAt)} if unplayed
          </div>
        )}
      </div>
    );
  }

  // ── EXPIRED (no contest) ─────────────────────────────────────────────────
  function Expired() {
    const opp = result?.opponentUsername ?? oppName;
    return (
      <div className="flex flex-col items-center text-center pt-12">
        <span className="mb-3 rounded-stamp border border-border px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground">
          NO CONTEST
        </span>
        <Eyebrow>duel expired</Eyebrow>
        <h1 className="font-display text-[34px] leading-[1.05] mt-2 mb-3 text-foreground">They never sat down.</h1>
        <p className="text-[15px] leading-relaxed text-muted-foreground max-w-[320px] mb-5">
          This duel expired — <b className="text-foreground">{opp}</b> didn't play their turn in time. No rating change
          for either of you.
        </p>
        <div className="flex gap-2.5">
          <GhostButton onClick={() => { setPhase("hub"); refreshList(); }}>Back to Duels</GhostButton>
          <PrimaryButton onClick={() => startDuel()}>
            <RefreshCw size={13} /> Challenge again
          </PrimaryButton>
        </div>
      </div>
    );
  }

  // ── A HUMAN DUEL THAT AWAITS THIS PLAYER ─────────────────────────────────────
  // Either a challenge received, or one this player sent and has not played yet.
  function Challenge() {
    const beat = challenge?.opponentScore;
    const mine = challenge?.youChallenged === true;
    return (
      <div className="flex flex-col items-center text-center pt-10">
        <span className="mb-4 rounded-stamp border border-primary px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-cap text-crema-text">
          DUEL CHALLENGE
        </span>
        <StampAvatar name={oppName} isBot={false} size="lg" />
        <div className="mt-4">
          <Eyebrow>your turn</Eyebrow>
        </div>
        <h1 className="font-display text-[32px] leading-[1.05] mt-2 mb-3 text-foreground">
          {mine ? `You challenged ${oppName}.` : `${oppName} challenged you.`}
        </h1>
        <p className="text-[15px] leading-relaxed text-muted-foreground max-w-[320px] mb-6">
          {beat != null ? (
            <>Casual duel — <b className="text-foreground">beat {beat} pts</b> to win. Faster correct answers score more.</>
          ) : (
            <>Same questions for both players. Web duels are casual.</>
          )}
        </p>
        <div className="flex items-center gap-3 mb-7">
          <div className="flex flex-col items-center rounded-xl border border-border bg-card px-5 py-3 min-w-[96px]">
            <span className="font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground">you</span>
            <span className="font-display text-[24px] leading-none text-foreground tabular-nums mt-1.5">{challenge?.yourRating ?? "—"}</span>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">vs</span>
          <div className="flex flex-col items-center rounded-xl border border-border bg-card px-5 py-3 min-w-[96px] max-w-[140px]">
            <span className="font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground truncate max-w-full">{oppName}</span>
            <span className="font-display text-[24px] leading-none text-foreground tabular-nums mt-1.5">{challenge?.oppRating ?? "—"}</span>
          </div>
        </div>
        <div className="flex gap-2.5">
          <GhostButton onClick={() => { setPhase("hub"); refreshList(); }}>Maybe later</GhostButton>
          <PrimaryButton onClick={() => { if (duelId) resumeDuel(duelId, false, oppName); }}>
            {mine ? "Play your turn" : "Accept & play"} <ArrowRight size={14} />
          </PrimaryButton>
        </div>
        <div className="mt-6 font-mono text-[10px] uppercase tracking-cap text-muted-foreground">
          {[expiresInLabel(duelExpiresAt), mine ? null : "declining costs no rating"].filter(Boolean).join(" · ")}
        </div>
      </div>
    );
  }

  // ── RESULTS ────────────────────────────────────────────────────────────────
  function Results() {
    if (!result || !result.ready) return Waiting();
    if (result.status === "expired") return Expired();

    const opp = result.isBotOpponent ? "DuelBot" : result.opponentUsername ?? "Opponent";
    const outcome = result.outcome;
    const banner =
      outcome === "won"
        ? { stamp: "You won 🏆", cls: "bg-success/[0.12] border-success", chip: "bg-success" }
        : outcome === "lost"
        ? { stamp: "You lost", cls: "bg-card border-border", chip: "bg-muted-foreground" }
        : { stamp: "Draw", cls: "bg-warn/10 border-warn", chip: "bg-warn" };

    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <GhostButton aria-label="back" className="px-2.5 py-2" onClick={() => { setPhase("hub"); refreshList(); }}>
            <ArrowLeft size={16} />
          </GhostButton>
        </div>

        {/* outcome banner + versus */}
        <div className={cn("rounded-2xl border px-[18px] py-4 text-center", banner.cls)}>
          <span className={cn("rounded-stamp px-2.5 py-0.5 font-mono text-[9.5px] uppercase tracking-cap text-crema-text-foreground", banner.chip)}>
            {banner.stamp}
          </span>
          <div className="mt-3.5">
            <VersusBlock
              youName={youName}
              youScore={result.yourScore}
              oppName={opp}
              oppScore={result.opponentScore}
              oppIsBot={result.isBotOpponent}
              outcome={outcome}
            />
          </div>
        </div>

        {/* add-friend — human opponents only (never a bot) */}
        {!result.isBotOpponent && result.opponentId && (
          <div className="flex justify-center">
            <AddFriend userId={result.opponentId} username={opp} size="sm" />
          </div>
        )}

        {/* rating / practice note */}
        {result.isBotOpponent ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-border bg-card px-3.5 py-3">
            <Dices size={15} className="text-muted-foreground" />
            <span className="flex-1 text-[13.5px] text-muted-foreground">
              Practice duel · <b className="text-foreground">rating unchanged</b>
            </span>
          </div>
        ) : result.yourRatingAfter !== null ? (
          (() => {
            const after = result.yourRatingAfter;
            const delta = after - (result.yourRatingBefore ?? after);
            return (
              <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3">
                <MonoCap>rating</MonoCap>
                <span className="flex-1" />
                <span className={cn("font-display text-[22px] leading-none tabular-nums", delta >= 0 ? "text-success" : "text-destructive")}>
                  {delta >= 0 ? "+" : ""}{delta}
                </span>
                <ArrowRight size={16} className="text-muted-foreground" />
                <span className="font-display text-[22px] leading-none tabular-nums text-foreground">
                  {after}
                </span>
              </div>
            );
          })()
        ) : (
          <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3">
            <MonoCap>Casual duel · No rating change or Beans</MonoCap>
          </div>
        )}

        {/* per-question comparison */}
        <SectionHead label="question by question" />
        <div>
          <div className="grid grid-cols-[26px_1fr_26px] gap-2.5 pb-1">
            <MonoCap className="text-[8.5px] text-center">you</MonoCap>
            <span />
            <MonoCap className="text-[8.5px] text-center">{result.isBotOpponent ? "bot" : "them"}</MonoCap>
          </div>
          {result.answers.map((a, i) => (
            <div key={a.questionId || i} className="grid grid-cols-[26px_1fr_26px] gap-2.5 items-center border-t border-border py-2.5">
              <Mark ok={a.yourCorrect} points={a.yourPoints} />
              <div className="text-[13px] leading-snug text-foreground">{a.question}</div>
              <Mark ok={a.opponentCorrect} points={a.opponentPoints} />
            </div>
          ))}
        </div>

        <div className="flex gap-2.5 mt-3">
          <GhostButton className="flex-1" onClick={() => { setPhase("hub"); refreshList(); }}>
            Back to Duels
          </GhostButton>
          <PrimaryButton
            className="flex-[2]"
            disabled={!duelId}
            onClick={async () => {
              if (!duelId) return;
              if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
              const r = await duelApi.rematch(duelId);
              await resumeDuel(r.duel.id, result.isBotOpponent, result.opponentUsername);
            }}
          >
            <RefreshCw size={14} /> Rematch
          </PrimaryButton>
        </div>
      </div>
    );
  }

  // ── save-rank sheet ──────────────────────────────────────────────────────
  function SaveRankSheet() {
    if (!stats) return null;
    return (
      <Sheet open={showSaveRank} onOpenChange={setShowSaveRank}>
        <SheetContent
          side="bottom"
          className="rounded-t-[22px] border-t border-border bg-popover p-[14px_18px_20px] max-w-md mx-auto"
        >
          <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text mb-1">
            don't lose your streak
          </div>
          <div className="font-display text-[28px] leading-none mb-4 text-foreground">Save your rank.</div>

          <div className="flex items-center gap-3.5 pb-3.5">
            <div className="text-center">
              <div className="font-display text-[44px] leading-none tabular-nums text-foreground">
                {stats.glickoRating}
              </div>
              <MonoCap className="text-[9px]">rating</MonoCap>
            </div>
            <div className="flex-1 flex gap-2">
              <div className="flex-1 text-center py-2.5 rounded-[10px] border border-border bg-card">
                <div className="font-display text-[22px] leading-none text-success">{stats.wins}</div>
                <MonoCap className="text-[8.5px]">wins</MonoCap>
              </div>
              <div className="flex-1 text-center py-2.5 rounded-[10px] border border-primary bg-accent">
                <div className="font-display text-[22px] leading-none text-primary">{stats.currentWinStreak}</div>
                <MonoCap className="text-[8.5px]">streak</MonoCap>
              </div>
            </div>
          </div>

          <p className="text-sm leading-relaxed text-muted-foreground mb-4">
            You're playing anonymously. Link an email and your{" "}
            <b className="text-foreground">{stats.glickoRating} rating</b> follows you to any device. Skip it and it
            vanishes when this session ends.
          </p>

          <PrimaryButton
            className="w-full"
            onClick={() => { setShowSaveRank(false); navigate("/"); }}
          >
            Create account · keep my rank
          </PrimaryButton>
          <GhostButton className="w-full mt-2" onClick={() => setShowSaveRank(false)}>
            Maybe later
          </GhostButton>
          <div className="font-mono text-[10px] tracking-[0.08em] text-muted-foreground text-center mt-3">
            still anonymous to opponents · no email shown
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-md mx-auto px-6 py-6">
        {phase === "hub" && Hub()}
        {phase === "challenge" && Challenge()}
        {phase === "finding" && Finding()}
        {phase === "playing" && Gameplay()}
        {phase === "result" && Results()}
      </div>
      {SaveRankSheet()}
    </div>
  );
}
