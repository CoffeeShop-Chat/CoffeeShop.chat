import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {useRoute, useNavigation} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  duelApi,
  type DuelQuestion,
  type DuelResult,
  type MyStats,
} from '@services/duelApi';
import {useUser} from '@contexts/UserContext';
import {useAppTheme, type AppTheme} from '@/theme/cafeQuotidien';
import {duelTokens, initialOf, stampTint, STAMP_INITIAL_COLOR} from '@/theme/duelTokens';
import {questionsBelow} from '@utils/questionsBelow';

// react-native-svg is NOT a dependency (would need a native rebuild), so the
// countdown uses a depleting horizontal progress bar instead of an SVG ring.
const FEEDBACK_MS = 1400;

type Feedback =
  | {kind: 'correct'; points: number}
  | {kind: 'incorrect'; correctAnswer: string}
  | {kind: 'timeout'; correctAnswer: string}
  | null;

function StampAvatar({
  name,
  isBot,
  size = 36,
}: {
  name: string;
  isBot?: boolean;
  size?: number;
}) {
  const theme = useAppTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View
      style={[
        styles.stamp,
        {
          width: size,
          height: size,
          borderRadius: size * 0.28,
          backgroundColor: stampTint(name, isBot, theme),
        },
        // Dark-only hairline ring (sheet §2c) — stamps float on near-black.
        theme.dark && styles.stampRing,
      ]}>
      {/* The name tints are dark in both themes, so their initial is light in
          both; only a bot's accent tile turns light in dark mode. */}
      <Text
        style={[
          styles.stampGlyph,
          {fontSize: size * 0.45, color: isBot ? theme.colors.onPrimary : STAMP_INITIAL_COLOR},
        ]}>
        {initialOf(name)}
      </Text>
    </View>
  );
}

/**
 * One run of this screen per duel. The navigator keeps the screen and only
 * changes `duelId` when a duel is opened while another one's screen is still on
 * the Duels tab (a challenge from Discover or a chat); everything below belongs
 * to one duel, its clock included, so it starts afresh.
 */
export function DuelScreen() {
  const {duelId} = useRoute<any>().params as {duelId: string};
  return <DuelRun key={duelId} duelId={duelId} />;
}

function DuelRun({duelId}: {duelId: string}) {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const {user} = useUser();
  const theme = useAppTheme();
  const tokens = useMemo(() => duelTokens(theme), [theme]);
  const styles = useMemo(() => makeStyles(theme), [theme]);

  const [q, setQ] = useState<DuelQuestion | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [score, setScore] = useState(0);
  const [isBotOpponent, setIsBotOpponent] = useState(false);
  const [oppName, setOppName] = useState('DuelBot');
  const [selected, setSelected] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [submitError, setSubmitError] = useState<{choice: string} | null>(null);
  const [done, setDone] = useState(false);
  const [result, setResult] = useState<DuelResult | null>(null);
  const [stats, setStats] = useState<MyStats | null>(null);
  const [showSaveRank, setShowSaveRank] = useState(false);

  const [chooseMode, setChooseMode] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const ranked = useRef(false);
  const activeQuestion = useRef<DuelQuestion | null>(null);
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    duelApi
      .detail(duelId)
      .then(({detail}) => {
        if (!active) return;
        setIsBotOpponent(detail.isBotOpponent);
        setOppName(
          detail.isBotOpponent
            ? 'DuelBot'
            : detail.opponent?.username ?? 'Opponent',
        );
        if (detail.playMode === 'choose') setChooseMode(true);
        else startRun(detail.playMode === 'verified' || !detail.playMode);
      })
      .catch(() => { if (active) setLoadFailed(true); });
    return () => {
      active = false;
      mounted.current = false;
      if (advance.current) clearTimeout(advance.current);
      if (tick.current) {
        clearInterval(tick.current);
      }
      if (poll.current) {
        clearInterval(poll.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startRun(verify: boolean) {
    ranked.current = verify;
    setChooseMode(false);
    void loadNext();
  }

  async function loadNext() {
    const res = await duelApi.next(duelId, ranked.current ? user?.id : undefined).catch(() => null);
    if (!mounted.current) return;
    if (!res) {
      setLoadFailed(true);
      return;
    }
    if (!res.question) {
      finishRun();
      return;
    }
    if (res.verified === false) ranked.current = false;
    const question = res.question;
    setQ(question);
    setSelected(null);
    setFeedback(null);
    activeQuestion.current = question;
    const timeLeft = question.remainingMs ?? question.timerMs;
    setRemaining(timeLeft);
    if (tick.current) {
      clearInterval(tick.current);
    }
    const startedAt = Date.now();
    tick.current = setInterval(() => {
      const left = timeLeft - (Date.now() - startedAt);
      setRemaining(Math.max(0, left));
      if (left <= 0) {
        clearInterval(tick.current!);
        void answer(question, '__timeout__');
      }
    }, 100);
  }

  function finishRun() {
    if (tick.current) {
      clearInterval(tick.current);
    }
    setDone(true);
    startPolling();
  }

  function startPolling() {
    if (poll.current) {
      return;
    }
    poll.current = setInterval(async () => {
      try {
        const res = await duelApi.result(duelId);
        setResult(res.result);
        if (res.result.ready) {
          clearInterval(poll.current!);
          poll.current = null;
          // Refresh stats so the save-rank prompt can gate on the record.
          duelApi
            .stats()
            .then(r => setStats(r.stats))
            .catch(() => {});
        }
      } catch {
        // ignore transient errors; keep polling
      }
    }, 1500);
  }

  async function answer(question: DuelQuestion, choice: string) {
    // Use the active ticket so a stale timer cannot submit for another round.
    if (activeQuestion.current !== question) return;
    activeQuestion.current = null;
    if (tick.current) {
      clearInterval(tick.current);
    }
    setSelected(choice);
    let res: Awaited<ReturnType<typeof duelApi.answer>>;
    try {
      res = await duelApi.answer(duelId, question.questionId, choice, ranked.current ? user?.id : undefined);
    } catch {
      // Retry only the original choice. The first request may already have committed.
      activeQuestion.current = question;
      setSubmitError({choice});
      return;
    }
    if (!mounted.current) return;
    setSubmitError(null);
    if (res.accepted && res.isCorrect) {
      setScore(s => s + res.pointsAwarded);
    }
    if (res.isCorrect) {
      setFeedback({kind: 'correct', points: res.pointsAwarded});
    } else if (res.timedOut || choice === '__timeout__') {
      setFeedback({kind: 'timeout', correctAnswer: res.correctAnswer});
    } else {
      setFeedback({kind: 'incorrect', correctAnswer: res.correctAnswer});
    }
    advance.current = setTimeout(() => {
      if (res.runComplete) {
        finishRun();
        return;
      }
      void loadNext();
    }, FEEDBACK_MS);
  }

  function retryAnswer() {
    if (!submitError || !q) {
      return;
    }
    const {choice} = submitError;
    setSubmitError(null);
    void answer(q, choice);
  }

  async function handleRematch() {
    try {
      if (poll.current) {
        clearInterval(poll.current);
        poll.current = null;
      }
      const res = await duelApi.rematch(duelId);
      navigation.replace('Duel', {duelId: res.duel.id});
    } catch {
      // ignore
    }
  }

  // Offer save-rank once a result is in for an anonymous player with a record.
  // Mirrors the web gating: ready result + !user.isRegistered + stats.totalDuels > 0.
  useEffect(() => {
    if (
      done &&
      result?.ready &&
      result.status !== 'expired' &&
      user &&
      !user.isRegistered &&
      stats &&
      stats.totalDuels > 0
    ) {
      setShowSaveRank(true);
    }
  }, [done, result?.ready, result?.status, user, stats]);

  function handleChallengeAgain() {
    // Rematch the same opponent; falls back to the hub if rematch fails.
    void handleRematch();
  }

  function handleCreateAccount() {
    setShowSaveRank(false);
    // Open the link-email flow in Settings (auto-opens the dialog via the param),
    // which links an email to this anonymous account via POST /api/users/link-email.
    navigation.navigate('Profile', {screen: 'Settings', params: {openLinkEmail: true}});
  }

  // ── DONE: waiting or results ───────────────────────────────────────────────
  if (done) {
    if (!result || !result.ready) {
      return <WaitingView score={score} oppName={oppName} navigation={navigation} />;
    }
    if (result.status === 'expired') {
      return (
        <ExpiredView
          oppName={result.opponentUsername ?? oppName}
          onBack={() => navigation.goBack()}
          onChallengeAgain={handleChallengeAgain}
        />
      );
    }
    return (
      <>
        <ResultsView
          result={result}
          oppName={oppName}
          onRematch={handleRematch}
          onBack={() => navigation.goBack()}
        />
        {stats && (
          <SaveRankSheet
            visible={showSaveRank}
            stats={stats}
            onCreateAccount={handleCreateAccount}
            onDismiss={() => setShowSaveRank(false)}
          />
        )}
      </>
    );
  }

  if (chooseMode || loadFailed) {
    return (
      <View style={[styles.centered, {paddingHorizontal: 28, gap: 16}]}>
        <Text style={styles.question}>{loadFailed ? 'Couldn’t load this duel' : `Play against ${oppName}`}</Text>
        {!loadFailed && <>
          <Text style={{color: theme.colors.onSurfaceVariant, textAlign: 'center'}}>
            Play without AI or outside help. Ratings and Beans count only if both players choose ranked and pass verification throughout. Otherwise this duel is casual.
          </Text>
          <TouchableOpacity accessibilityRole="button" style={[styles.ghostBtnBlock, {backgroundColor: theme.colors.primary}]} onPress={() => startRun(true)}>
            <Text style={styles.primaryBtnText}>Play ranked</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" style={styles.ghostBtnBlock} onPress={() => startRun(false)}>
            <Text style={styles.ghostBtnText}>Play casual</Text>
          </TouchableOpacity>
        </>}
        <TouchableOpacity accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Text style={styles.ghostBtnText}>Back to Duels</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── LOADING ────────────────────────────────────────────────────────────────
  if (!q) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
        <Text style={styles.loadingText}>Setting the table…</Text>
      </View>
    );
  }

  // ── GAMEPLAY ───────────────────────────────────────────────────────────────
  const total = q.total;
  const filled = q.index; // answered so far
  const secondsLeft = Math.ceil(remaining / 1000);
  const fraction = q.timerMs > 0 ? remaining / q.timerMs : 0;
  const timerColor =
    secondsLeft <= 4
      ? theme.colors.error
      : secondsLeft <= 7
      ? theme.colors.warn
      : theme.colors.primary;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.gameContent}>
      {/* top bar */}
      <View style={[styles.topBar, {paddingTop: insets.top + 8}]}>
        <View style={styles.topRow}>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => navigation.goBack()}>
            <Text style={styles.iconBtnText}>✕</Text>
          </TouchableOpacity>
          <View style={styles.pips}>
            {Array.from({length: total}).map((_, i) => (
              <View
                key={i}
                style={[
                  styles.pip,
                  {
                    backgroundColor:
                      i < filled
                        ? theme.colors.primary
                        : i === filled
                        ? tokens.ink3
                        : theme.colors.outline,
                  },
                ]}
              />
            ))}
          </View>
          <Text style={styles.qCount}>
            Q {q.index + 1}/{total}
          </Text>
        </View>
        <View style={styles.topRow2}>
          <View style={styles.oppPill}>
            <View
              style={[
                styles.dot,
                {backgroundColor: isBotOpponent ? tokens.ink3 : theme.colors.success},
              ]}
            />
            <Text style={styles.oppPillText}>
              {isBotOpponent ? `practice · ${oppName}` : `${ranked.current ? "ranked attempt" : "casual"} · ${oppName}`}
            </Text>
          </View>
          <View style={{flex: 1}} />
          <Text style={styles.monoCap}>score</Text>
          <Text style={styles.scoreNum}>{score}</Text>
        </View>
      </View>

      {/* countdown (bar fallback for the design's ring) */}
      <View style={styles.countdownWrap}>
        <Text style={[styles.countdownNum, {color: timerColor}]}>
          {secondsLeft}
        </Text>
        <View style={styles.countdownTrack}>
          <View
            style={[
              styles.countdownFill,
              {
                width: `${Math.max(0, Math.min(1, fraction)) * 100}%`,
                backgroundColor: timerColor,
              },
            ]}
          />
        </View>
      </View>

      {/* question ticket */}
      <View style={styles.ticket}>
        <View style={styles.ticketHead}>
          <View style={styles.qNumBadge}>
            <Text style={styles.qNumBadgeText}>
              QUESTION №{String(q.index + 1).padStart(2, '0')}
            </Text>
          </View>
          <View style={{flex: 1}} />
          <Text style={styles.ticketMeta}>
            {q.difficulty} · {q.interest}
          </Text>
        </View>
        <Text style={styles.question}>{q.question}</Text>
        <View style={styles.divider} />
        <View style={{gap: 8}}>
          {q.options.map((opt, i) => {
            const picked = selected === opt;
            const locked = selected !== null || feedback !== null;
            return (
              <TouchableOpacity
                key={opt}
                disabled={locked}
                activeOpacity={0.8}
                onPress={() => answer(q, opt)}
                style={[
                  styles.option,
                  picked && styles.optionPicked,
                  locked && !picked && styles.optionDim,
                ]}>
                <View
                  style={[styles.optKey, picked && styles.optKeyPicked]}>
                  <Text
                    style={[
                      styles.optKeyText,
                      picked && styles.optKeyTextPicked,
                    ]}>
                    {i + 1}
                  </Text>
                </View>
                <Text style={styles.optText}>{opt}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* feedback bar / hint */}
      {feedback ? (
        <FeedbackBar fb={feedback} />
      ) : (
        !submitError && (
          <Text style={styles.hint}>correct answers earn a speed bonus</Text>
        )
      )}

      {/* submit-error banner (network/server failure) + retry */}
      {submitError && (
        <View
          style={[
            styles.feedback,
            {backgroundColor: tokens.dangerSoft, borderColor: theme.colors.error},
          ]}>
          <Text style={[styles.feedbackSub, {color: theme.colors.error}]}>
            Couldn't submit your answer — check your connection.
          </Text>
          <TouchableOpacity onPress={retryAnswer} style={styles.retryBtn}>
            <Text style={[styles.retryText, {color: theme.colors.error}]}>
              Retry
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
  );
}

// ── feedback bar ─────────────────────────────────────────────────────────────
function FeedbackBar({fb}: {fb: NonNullable<Feedback>}) {
  const theme = useAppTheme();
  const tokens = useMemo(() => duelTokens(theme), [theme]);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  if (fb.kind === 'correct') {
    return (
      <View
        style={[
          styles.feedback,
          {borderColor: theme.colors.success, backgroundColor: tokens.successSoft},
        ]}>
        <View style={[styles.feedbackStamp, {backgroundColor: theme.colors.success}]}>
          <Text style={styles.feedbackStampText}>CORRECT</Text>
        </View>
        <Text style={styles.feedbackSub}>nicely played</Text>
        <Text style={[styles.feedbackBig, {color: theme.colors.success}]}>
          +{fb.points} pts
        </Text>
      </View>
    );
  }
  const isTimeout = fb.kind === 'timeout';
  const sub = isTimeout
    ? `ran out — answer was ${fb.correctAnswer}`
    : `the answer was ${fb.correctAnswer}`;
  return (
    <View
      style={[
        styles.feedback,
        {
          borderColor: isTimeout ? theme.colors.warn : theme.colors.error,
          backgroundColor: isTimeout ? tokens.warnSoft : tokens.dangerSoft,
        },
      ]}>
      <View
        style={[
          styles.feedbackStamp,
          {backgroundColor: isTimeout ? theme.colors.warn : theme.colors.error},
        ]}>
        <Text style={styles.feedbackStampText}>
          {isTimeout ? "TIME'S UP" : 'NOT QUITE'}
        </Text>
      </View>
      <Text style={styles.feedbackSub}>{sub}</Text>
      <Text style={[styles.feedbackBig, {color: tokens.ink3}]}>+0 pts</Text>
    </View>
  );
}

// ── waiting view (run in, result not ready) ──────────────────────────────────
function WaitingView({
  score,
  oppName,
  navigation,
}: {
  score: number;
  oppName: string;
  navigation: any;
}) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.centerContent, {paddingTop: insets.top + 26}]}>
      <View style={styles.waitingAvatarWrap}>
        <StampAvatar name={oppName} size={64} />
      </View>
      <View style={styles.asyncBadge}>
        <Text style={styles.asyncBadgeText}>ASYNC · YOUR RUN IS IN</Text>
      </View>
      <Text style={styles.eyebrow}>—— hold the table ——</Text>
      <Text style={styles.bigDisplay}>Nicely played.</Text>
      <Text style={styles.waitingBody}>
        Your run's in — <Text style={styles.bold}>{score} pts</Text>. Waiting for{' '}
        <Text style={styles.bold}>{oppName}</Text> to finish. We'll ping
        you the second they finish.
      </Text>
      <View style={styles.runCard}>
        <Text style={styles.monoCap}>your run</Text>
        <View style={styles.runCardLine} />
        <Text style={styles.scoreNum}>{score}</Text>
      </View>
      <ActivityIndicator color={theme.colors.primary} style={{marginBottom: 18}} />
      <TouchableOpacity
        style={styles.ghostBtnBlock}
        onPress={() => navigation.goBack()}>
        <Text style={styles.ghostBtnText}>Back to Duels</Text>
      </TouchableOpacity>
      <Text style={styles.fineprint}>the challenge expires if it isn't played in time</Text>
    </ScrollView>
  );
}

// ── expired view (no contest) ────────────────────────────────────────────────
function ExpiredView({
  oppName,
  onBack,
  onChallengeAgain,
}: {
  oppName: string;
  onBack: () => void;
  onChallengeAgain: () => void;
}) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.centerContent, {paddingTop: insets.top + 26}]}>
      <TouchableOpacity
        style={[styles.iconBtn, styles.expiredBack]}
        onPress={onBack}>
        <Text style={styles.iconBtnText}>←</Text>
      </TouchableOpacity>

      <View style={styles.expiredClockWrap}>
        <StampAvatar name={oppName} size={40} />
      </View>
      <View style={styles.asyncBadge}>
        <Text style={styles.asyncBadgeText}>NO CONTEST</Text>
      </View>
      <Text style={styles.eyebrow}>—— duel expired ——</Text>
      <Text style={styles.bigDisplay}>They never sat down.</Text>
      <Text style={styles.waitingBody}>
        This duel expired — <Text style={styles.bold}>{oppName}</Text> didn't play
        their turn in time. No rating change for either of you.
      </Text>
      <View style={styles.expiredBtns}>
        <TouchableOpacity style={styles.ghostBtnFlex} onPress={onBack}>
          <Text style={styles.ghostBtnText}>Back to Duels</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.primaryBtnFlex}
          onPress={onChallengeAgain}>
          <Text style={styles.primaryBtnText}>↻ Challenge again</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

// ── save-rank sheet (registration prompt for anonymous players) ───────────────
function SaveRankSheet({
  visible,
  stats,
  onCreateAccount,
  onDismiss,
}: {
  visible: boolean;
  stats: MyStats;
  onCreateAccount: () => void;
  onDismiss: () => void;
}) {
  const theme = useAppTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onDismiss}>
      <View style={styles.sheetBackdrop}>
        <TouchableOpacity
          style={styles.sheetBackdropTap}
          activeOpacity={1}
          onPress={onDismiss}
        />
        <View style={styles.sheet}>
          <View style={styles.sheetGrip} />
          <Text style={styles.sheetEyebrow}>don't lose your streak</Text>
          <Text style={styles.sheetTitle}>Save your rank.</Text>

          <View style={styles.sheetStatsRow}>
            <View style={styles.sheetRatingCol}>
              <Text style={styles.sheetRating}>{stats.glickoRating}</Text>
              <Text style={styles.monoCap}>rating</Text>
            </View>
            <View style={styles.sheetStatsBoxes}>
              <View style={styles.sheetStatBox}>
                <Text style={[styles.sheetStatNum, {color: theme.colors.success}]}>
                  {stats.wins}
                </Text>
                <Text style={styles.monoCap}>wins</Text>
              </View>
              <View style={[styles.sheetStatBox, styles.sheetStatBoxAccent]}>
                <Text style={[styles.sheetStatNum, {color: theme.colors.primary}]}>
                  {stats.currentWinStreak}
                </Text>
                <Text style={styles.monoCap}>streak</Text>
              </View>
            </View>
          </View>

          <Text style={styles.sheetBody}>
            You're playing anonymously. Link an email and your{' '}
            <Text style={styles.bold}>{stats.glickoRating} rating</Text> follows
            you to any device. Skip it and it vanishes when this session ends.
          </Text>

          <TouchableOpacity
            style={styles.sheetPrimaryBtn}
            onPress={onCreateAccount}>
            <Text style={styles.primaryBtnText}>
              Create account · keep my rank
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.sheetGhostBtn} onPress={onDismiss}>
            <Text style={styles.ghostBtnText}>Maybe later</Text>
          </TouchableOpacity>
          <Text style={styles.sheetFineprint}>
            still anonymous to opponents · no email shown
          </Text>
        </View>
      </View>
    </Modal>
  );
}

// ── results view ─────────────────────────────────────────────────────────────
/**
 * The outcome and the questions scroll; the two actions stay in a bar above the
 * tab bar, so neither is ever out of reach. Design: docs/design/2027-01-01-duel-
 * result-fits-claude-design-prompt.md.
 */
export function ResultsView({
  result,
  oppName,
  onRematch,
  onBack,
}: {
  result: DuelResult;
  oppName: string;
  onRematch: () => void;
  onBack: () => void;
}) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const tokens = useMemo(() => duelTokens(theme), [theme]);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const opp = result.isBotOpponent
    ? 'DuelBot'
    : result.opponentUsername ?? oppName;
  const outcome = result.outcome;
  const banner =
    outcome === 'won'
      ? {stamp: 'YOU WON 🏆', color: theme.colors.success, bg: tokens.successSoft, ink: theme.colors.onPrimary}
      : outcome === 'lost'
      ? {
          stamp: 'YOU LOST',
          color: theme.dark ? tokens.ink3 : theme.colors.onSurfaceVariant,
          bg: theme.colors.surface,
          ink: theme.colors.onPrimary,
        }
      : {
          stamp: 'DRAW',
          color: theme.colors.warn,
          bg: tokens.warnSoft,
          ink: theme.dark ? theme.colors.onPrimary : theme.colors.onSurface,
        };

  const youWins = outcome === 'won';
  const oppWins = outcome === 'lost';

  // How many questions are still below the part in view, for the marker.
  const scrolledTo = useRef(0);
  const viewHeight = useRef(0);
  const questionsTop = useRef(0);
  const rows = useRef<({y: number; height: number} | undefined)[]>([]);
  const [below, setBelow] = useState(0);
  const count = () =>
    setBelow(
      questionsBelow(
        result.answers.map((_, i) => {
          const row = rows.current[i];
          return row && questionsTop.current + row.y + row.height;
        }),
        scrolledTo.current,
        viewHeight.current,
      ),
    );

  return (
    <View style={[styles.screen, {paddingTop: insets.top}]}>
      <ScrollView
        style={styles.resultScroll}
        contentContainerStyle={styles.resultContent}
        scrollEventThrottle={16}
        onLayout={e => {
          viewHeight.current = e.nativeEvent.layout.height;
          count();
        }}
        onScroll={e => {
          scrolledTo.current = e.nativeEvent.contentOffset.y;
          count();
        }}>
        {/* outcome banner + versus block */}
        <View
          style={[
            styles.banner,
            {borderColor: banner.color, backgroundColor: banner.bg},
          ]}>
          <View style={[styles.bannerStamp, {backgroundColor: banner.color}]}>
            <Text style={[styles.bannerStampText, {color: banner.ink}]}>{banner.stamp}</Text>
          </View>
          <View style={styles.vs}>
            <View style={styles.vsSide}>
              <StampAvatar name="You" size={36} />
              <Text
                style={[
                  styles.vsScore,
                  {color: youWins ? theme.colors.primary : theme.colors.onSurface, opacity: oppWins ? 0.7 : 1},
                ]}>
                {result.yourScore}
              </Text>
              <Text style={styles.vsWho}>you</Text>
            </View>
            <Text style={styles.vsDash}>—</Text>
            <View style={styles.vsSide}>
              <StampAvatar name={opp} isBot={result.isBotOpponent} size={36} />
              <Text
                style={[
                  styles.vsScore,
                  {color: oppWins ? theme.colors.primary : theme.colors.onSurface, opacity: youWins ? 0.7 : 1},
                ]}>
                {result.opponentScore}
              </Text>
              <Text style={styles.vsWho}>{opp}</Text>
            </View>
          </View>
        </View>

        {/* rating / practice note */}
        {result.isBotOpponent ? (
          <View style={[styles.ratingNote, styles.ratingNoteDashed]}>
            <Text style={styles.ratingNoteText}>
              Practice duel · <Text style={styles.bold}>rating unchanged</Text>
            </Text>
          </View>
        ) : result.yourRatingAfter !== null ? (
          (() => {
            const after = result.yourRatingAfter;
            const delta = after - (result.yourRatingBefore ?? after);
            return (
              <View style={styles.ratingNote}>
                <Text style={styles.resultCap}>rating</Text>
                <View style={{flex: 1}} />
                <Text
                  style={[
                    styles.ratingDelta,
                    {color: delta >= 0 ? theme.colors.success : theme.colors.error},
                  ]}>
                  {delta >= 0 ? '+' : ''}
                  {delta}
                </Text>
                <Text style={styles.ratingArrow}>→</Text>
                <Text style={styles.ratingNew}>{after}</Text>
              </View>
            );
          })()
        ) : (
          <View style={styles.ratingNote}>
            <Text style={styles.ratingNoteText}>Casual duel · No rating change or Beans</Text>
          </View>
        )}

        {/* per-question comparison */}
        <View style={styles.sectionHead}>
          <Text style={styles.resultCap}>question by question</Text>
          <View style={styles.sectionLine} />
        </View>
        <View style={styles.cmpHead}>
          <Text style={styles.cmpHeadCol}>you</Text>
          <View style={{flex: 1}} />
          <Text style={styles.cmpHeadCol}>
            {result.isBotOpponent ? 'bot' : 'them'}
          </Text>
        </View>
        <View
          testID="questions"
          onLayout={e => {
            questionsTop.current = e.nativeEvent.layout.y;
            count();
          }}>
          {result.answers.map((a, i) => (
            <View
              key={a.questionId || i}
              testID={`question-${i}`}
              onLayout={e => {
                rows.current[i] = e.nativeEvent.layout;
                count();
              }}
              style={styles.cmpRow}>
              <Mark ok={a.yourCorrect} points={a.yourPoints} />
              <Text style={styles.cmpQ} numberOfLines={3}>
                {a.question}
              </Text>
              <Mark ok={a.opponentCorrect} points={a.opponentPoints} />
            </View>
          ))}
        </View>
      </ScrollView>

      <View style={styles.resultBar}>
        {below > 0 && (
          <View style={styles.moreWrap} pointerEvents="none">
            <View testID="more-questions" style={styles.more}>
              <Text style={styles.moreText} maxFontSizeMultiplier={1.2}>
                {below} more ↓
              </Text>
            </View>
          </View>
        )}
        <TouchableOpacity
          accessibilityRole="button"
          style={[styles.resultBtn, styles.resultBtnBack]}
          onPress={onBack}>
          <Text style={styles.ghostBtnText} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            Back to Duels
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          style={[styles.resultBtn, styles.resultBtnRematch]}
          onPress={onRematch}>
          <Text style={styles.primaryBtnText} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            ↻ Rematch
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function Mark({ok, points}: {ok: boolean; points: number}) {
  const theme = useAppTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.markCol}>
      <View
        style={[
          styles.mark,
          {backgroundColor: ok ? theme.colors.success : theme.colors.surface},
        ]}>
        <Text style={[styles.markText, {color: ok ? theme.colors.onPrimary : theme.colors.onSurfaceVariant}]}>
          {ok ? '✓' : '✗'}
        </Text>
      </View>
      <Text style={styles.markPts}>{points}</Text>
    </View>
  );
}

const makeStyles = (t: AppTheme) => {
  const d = duelTokens(t);
  return StyleSheet.create({
    screen: {flex: 1, backgroundColor: t.colors.background},
    gameContent: {paddingBottom: 40},
    centerContent: {
      padding: 22,
      paddingTop: 50,
      alignItems: 'center',
    },
    centered: {
      flex: 1,
      backgroundColor: t.colors.background,
      alignItems: 'center',
      justifyContent: 'center',
    },
    loadingText: {marginTop: 12, color: t.colors.onSurfaceVariant, fontFamily: 'JetBrainsMono_400Regular', fontSize: 12},

    // top bar
    topBar: {
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: t.colors.outline,
    },
    topRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
    topRow2: {flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10},
    iconBtn: {
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    iconBtnText: {color: t.colors.onSurfaceVariant, fontSize: 13},
    pips: {flexDirection: 'row', gap: 4, flex: 1},
    pip: {flex: 1, height: 4, borderRadius: 2},
    qCount: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 11, color: t.colors.onSurfaceVariant},
    oppPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 999,
      backgroundColor: t.colors.surface,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    oppPillText: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 10.5, color: t.colors.onSurfaceVariant},
    dot: {width: 6, height: 6, borderRadius: 3},
    monoCap: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: d.ink3,
      textTransform: 'uppercase',
      letterSpacing: 1,
    },
    scoreNum: {fontSize: 22, fontWeight: '800', color: t.colors.primary, lineHeight: 24},

    // countdown
    countdownWrap: {alignItems: 'center', paddingHorizontal: 22, marginTop: 16, marginBottom: 18},
    countdownNum: {fontSize: 30, fontWeight: '800', marginBottom: 8},
    countdownTrack: {
      width: '100%',
      height: 8,
      borderRadius: 4,
      backgroundColor: t.colors.outline,
      overflow: 'hidden',
    },
    countdownFill: {height: 8, borderRadius: 4},

    // ticket
    ticket: {
      marginHorizontal: 22,
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 16,
      backgroundColor: t.colors.surface,
      padding: 18,
    },
    ticketHead: {flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8},
    qNumBadge: {
      backgroundColor: t.colors.primary,
      borderRadius: 6,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    qNumBadgeText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: t.colors.onPrimary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    ticketMeta: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10,
      color: d.ink3,
      textTransform: 'uppercase',
    },
    question: {fontSize: 22, fontWeight: '700', color: t.colors.onSurface, lineHeight: 28},
    divider: {
      borderTopWidth: 1,
      borderStyle: 'dashed',
      borderColor: t.colors.outline,
      marginVertical: 14,
    },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 10,
      backgroundColor: t.colors.background,
      paddingHorizontal: 12,
      paddingVertical: 13,
      minHeight: 48,
    },
    optionPicked: {borderColor: t.colors.primary, backgroundColor: d.cremaSoft},
    optionDim: {opacity: 0.55},
    optKey: {
      width: 24,
      height: 24,
      borderRadius: 6,
      backgroundColor: t.colors.onSurface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    optKeyPicked: {backgroundColor: t.colors.primary},
    optKeyText: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 12, color: t.colors.onPrimary},
    optKeyTextPicked: {color: t.colors.onPrimary},
    optText: {flex: 1, fontSize: 15, color: t.colors.onSurface},
    hint: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10.5,
      color: d.ink3,
      textAlign: 'center',
      letterSpacing: 1,
      marginTop: 16,
      paddingHorizontal: 22,
    },

    // feedback
    feedback: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginTop: 16,
      marginHorizontal: 22,
    },
    feedbackStamp: {borderRadius: 5, paddingHorizontal: 8, paddingVertical: 3},
    feedbackStampText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: t.colors.onPrimary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    feedbackSub: {flex: 1, fontFamily: 'JetBrainsMono_400Regular', fontSize: 10.5, color: t.colors.onSurfaceVariant},
    feedbackBig: {fontSize: 22, fontWeight: '800'},
    retryBtn: {minHeight: 48, justifyContent: 'center'},
    retryText: {fontWeight: '700'},

    // waiting
    waitingAvatarWrap: {marginBottom: 18},
    eyebrow: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10,
      color: t.colors.primary,
      textTransform: 'uppercase',
      letterSpacing: 2,
      marginBottom: 8,
    },
    asyncBadge: {
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 4,
      marginBottom: 12,
    },
    asyncBadgeText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: t.colors.onSurfaceVariant,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    bigDisplay: {fontSize: 34, fontWeight: '700', color: t.colors.onSurface, marginBottom: 12},
    waitingBody: {
      fontSize: 15,
      color: t.colors.onSurfaceVariant,
      textAlign: 'center',
      lineHeight: 22,
      maxWidth: 320,
      marginBottom: 18,
    },
    bold: {color: t.colors.onSurface, fontWeight: '700'},
    runCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 14,
      backgroundColor: t.colors.surface,
      padding: 14,
      width: '100%',
      marginBottom: 18,
    },
    runCardLine: {flex: 1, height: 1, backgroundColor: t.colors.outline},
    ghostBtnBlock: {
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 12,
      paddingVertical: 13,
      alignItems: 'center',
      width: '100%',
      maxWidth: 300,
    },
    ghostBtnText: {color: t.colors.onSurface, fontWeight: '600', fontSize: 14},
    fineprint: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10.5,
      color: d.ink3,
      letterSpacing: 1,
      marginTop: 14,
    },

    // expired (no contest)
    expiredBack: {alignSelf: 'flex-start', marginBottom: 24},
    expiredClockWrap: {marginBottom: 18},
    expiredBtns: {flexDirection: 'row', gap: 10, marginTop: 4},

    // save-rank sheet
    sheetBackdrop: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(34,25,18,0.45)'},
    sheetBackdropTap: {flex: 1},
    sheet: {
      backgroundColor: t.colors.background,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderTopWidth: 1,
      borderColor: t.colors.outline,
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 28,
    },
    sheetGrip: {
      alignSelf: 'center',
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: t.colors.outline,
      marginBottom: 14,
    },
    sheetEyebrow: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10,
      color: t.colors.primary,
      textTransform: 'uppercase',
      letterSpacing: 2,
      marginBottom: 4,
    },
    sheetTitle: {fontSize: 28, fontWeight: '700', color: t.colors.onSurface, marginBottom: 16},
    sheetStatsRow: {flexDirection: 'row', alignItems: 'center', gap: 14, paddingBottom: 14},
    sheetRatingCol: {alignItems: 'center'},
    sheetRating: {fontSize: 44, fontWeight: '800', color: t.colors.onSurface, lineHeight: 46},
    sheetStatsBoxes: {flex: 1, flexDirection: 'row', gap: 8},
    sheetStatBox: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 10,
      backgroundColor: t.colors.surface,
    },
    sheetStatBoxAccent: {borderColor: t.colors.primary, backgroundColor: d.cremaSoft},
    sheetStatNum: {fontSize: 22, fontWeight: '800', lineHeight: 24},
    sheetBody: {fontSize: 14, color: t.colors.onSurfaceVariant, lineHeight: 21, marginBottom: 16},
    sheetPrimaryBtn: {
      backgroundColor: t.colors.primary,
      borderRadius: 12,
      paddingVertical: 14,
      alignItems: 'center',
    },
    sheetGhostBtn: {
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 12,
      paddingVertical: 13,
      alignItems: 'center',
      marginTop: 8,
    },
    sheetFineprint: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 10,
      color: d.ink3,
      letterSpacing: 0.5,
      textAlign: 'center',
      marginTop: 12,
    },

    // result: what scrolls, and the bar with the two actions that does not
    resultScroll: {flex: 1},
    resultContent: {paddingHorizontal: 22, paddingTop: 8, paddingBottom: 24},
    resultCap: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: t.colors.onSurfaceVariant,
      textTransform: 'uppercase',
      letterSpacing: 1,
    },
    resultBar: {
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 22,
      paddingVertical: 12,
      borderTopWidth: 1,
      borderTopColor: t.colors.outline,
      backgroundColor: t.colors.background,
    },
    resultBtn: {minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center'},
    resultBtnBack: {flex: 2, borderWidth: 1, borderColor: t.colors.outline},
    resultBtnRematch: {flex: 3, backgroundColor: t.colors.primary},
    // Centred on the bar's upper line.
    moreWrap: {position: 'absolute', top: -12, left: 0, right: 0, alignItems: 'center'},
    more: {
      minHeight: 22,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 6,
      backgroundColor: t.colors.background,
      paddingHorizontal: 10,
    },
    moreText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: t.colors.onSurfaceVariant,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },

    // results banner / versus
    banner: {
      borderWidth: 1,
      borderRadius: 16,
      paddingHorizontal: 18,
      paddingVertical: 16,
      alignItems: 'center',
      marginBottom: 14,
    },
    bannerStamp: {borderRadius: 6, paddingHorizontal: 9, paddingVertical: 3},
    bannerStampText: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: t.colors.onPrimary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    vs: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, marginTop: 14},
    vsSide: {alignItems: 'center', gap: 6},
    vsScore: {fontFamily: 'BricolageGrotesque_600SemiBold', fontSize: 48, lineHeight: 50},
    vsWho: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 9.5,
      color: t.colors.onSurfaceVariant,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    vsDash: {fontSize: 28, color: d.ink3},

    ratingNote: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 12,
      backgroundColor: t.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 10,
      minHeight: 44,
      marginBottom: 14,
    },
    ratingNoteDashed: {borderStyle: 'dashed'},
    ratingNoteText: {flex: 1, fontSize: 13.5, color: t.colors.onSurfaceVariant},
    ratingNum: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 13, color: t.colors.onSurfaceVariant},
    ratingDelta: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 18, fontWeight: '800'},
    ratingArrow: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 16, color: d.ink3},
    ratingNew: {
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 18,
      fontWeight: '800',
      color: t.colors.onSurface,
    },

    sectionHead: {flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8},
    sectionLine: {flex: 1, height: 1, backgroundColor: t.colors.outline},
    cmpHead: {flexDirection: 'row', alignItems: 'center', paddingBottom: 4},
    cmpHeadCol: {
      width: 26,
      textAlign: 'center',
      fontFamily: 'JetBrainsMono_400Regular',
      fontSize: 8.5,
      color: t.colors.onSurfaceVariant,
      textTransform: 'uppercase',
    },
    cmpRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderTopWidth: 1,
      borderTopColor: t.colors.outline,
      paddingVertical: 10,
    },
    cmpQ: {flex: 1, fontSize: 13, color: t.colors.onSurface, lineHeight: 17},
    markCol: {alignItems: 'center', gap: 3, width: 26},
    mark: {
      width: 24,
      height: 24,
      borderRadius: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    markText: {fontSize: 13, fontWeight: '700'},
    markPts: {fontFamily: 'JetBrainsMono_400Regular', fontSize: 9, color: t.colors.onSurfaceVariant},

    ghostBtnFlex: {
      flex: 1,
      borderWidth: 1,
      borderColor: t.colors.outline,
      borderRadius: 12,
      paddingVertical: 13,
      alignItems: 'center',
    },
    primaryBtnFlex: {
      flex: 2,
      backgroundColor: t.colors.primary,
      borderRadius: 12,
      paddingVertical: 13,
      alignItems: 'center',
    },
    primaryBtnText: {color: t.colors.onPrimary, fontWeight: '700', fontSize: 15},

    stamp: {alignItems: 'center', justifyContent: 'center'},
    stampRing: {borderWidth: 1, borderColor: t.colors.outline},
    stampGlyph: {color: t.colors.onPrimary, fontWeight: '700'},
  });
};

export default DuelScreen;
