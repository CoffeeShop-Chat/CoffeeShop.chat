// Pure rules for scripts/claude-check-trivia.ts: what the two-Claude-model
// check (scripts/triage-pending-trivia.ts's rule, server/ai/triagePending.ts)
// does to a production question. Founder decision 2026-12-22: Codex's
// 'ai:codex' questions and its unapplied fix proposals go through this check.
import { hashQuestion } from "../triviaDeduplication";
import type { TriageDecision } from "./triagePending";

/** Update for an existing live question after both models have voted. */
export function sourceCheckUpdate(decision: TriageDecision):
  | { source: string }
  | { status: "rejected"; isActive: false }
  | { status: "pending_review" } {
  if (decision === "publish") return { source: "ai:consensus" };
  if (decision === "reject") return { status: "rejected", isActive: false };
  return { status: "pending_review" };
}

export interface Proposal {
  id: string;
  interest: string;
  difficulty: string;
  question: string;
  correctAnswer: string;
  wrongAnswers: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Minimal RFC 4180 CSV reader (quoted fields, doubled quotes, newlines in quotes). */
function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  return rows;
}

/**
 * The audit's census queue (data/audit-20261220/census-report/queue.csv) as
 * proposals: the proposed wording, answer and exactly three distinct wrong
 * answers. Rows that would not make a valid question are skipped.
 */
export function parseProposals(csv: string): Proposal[] {
  const [head, ...rows] = readCsv(csv);
  if (!head) return [];
  const col = (name: string) => head.indexOf(name);
  const at = { id: col("id"), interest: col("interest"), difficulty: col("difficulty"), q: col("proposal"), key: col("proposed_key"), alts: col("proposed_alternatives") };
  const out: Proposal[] = [];
  for (const r of rows) {
    const id = (r[at.id] ?? "").trim();
    const question = (r[at.q] ?? "").trim();
    const correctAnswer = (r[at.key] ?? "").trim();
    let wrongAnswers: string[] = [];
    try { wrongAnswers = (JSON.parse(r[at.alts] ?? "[]") as unknown[]).map((a) => String(a).trim()); } catch { continue; }
    const distinct = new Set([correctAnswer.toLowerCase(), ...wrongAnswers.map((a) => a.toLowerCase())]);
    if (!UUID.test(id) || !question || !correctAnswer || wrongAnswers.length !== 3
      || wrongAnswers.some((a) => !a) || distinct.size !== 4) continue;
    out.push({ id, interest: (r[at.interest] ?? "").trim(), difficulty: (r[at.difficulty] ?? "").trim(), question, correctAnswer, wrongAnswers });
  }
  return out;
}

/** Update that applies an approved proposal, with a fresh duplicate fingerprint. */
export function proposalUpdate(p: Proposal) {
  return {
    question: p.question,
    correctAnswer: p.correctAnswer,
    wrongAnswers: p.wrongAnswers,
    normalizedHash: hashQuestion(p.question),
  };
}

type LoggedVerdict = { approve: boolean; confidence: number; issues: string[] };

/**
 * Read a decision log (one JSON object per line, later lines win). Items with
 * a decision other than "error" are settled. An item whose models answered but
 * whose database step failed keeps both verdicts, so a re-run can apply them
 * without asking the models again (a dropped DB tunnel on 2026-12-22 failed
 * 483 writes after both models had already voted).
 */
export function readCheckLog(lines: string[]): { decided: Set<string>; prior: Map<string, { a: LoggedVerdict; b: LoggedVerdict }> } {
  const decided = new Set<string>();
  const prior = new Map<string, { a: LoggedVerdict; b: LoggedVerdict }>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    if (e.decision !== "error") {
      decided.add(e.id);
      prior.delete(e.id);
    } else if (e.a && e.b) {
      prior.set(e.id, { a: e.a, b: e.b });
    }
  }
  return { decided, prior };
}
