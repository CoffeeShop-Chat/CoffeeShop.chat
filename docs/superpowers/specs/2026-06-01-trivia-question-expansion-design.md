# Trivia Question Expansion & Freshness — Design Spec

**Date:** 2026-06-01
**Status:** Approved design, pre-implementation
**Author:** Brainstorming session (muntasir + Claude)
**Feature:** Expand and freshen the GeoWhisper trivia question pool (used by solo TriviaBot + Trivia Duels), addressing the original "the questions feel limited" concern now that the duels social layer has shipped.

---

## 1. Problem & Goal

The original ask that kicked off the duels work was *"the questions feel limited."* That was consciously deferred — research said social/rivalry mechanics drive retention more than raw question volume, so we built duels first. With duels shipped (#9/#12/#15/#17/#19), this spec returns to the question pool itself.

### Current state (verified)
- `triviaQuestions`: `interest, difficulty, question, correctAnswer, wrongAnswers[3], isActive`. **No** provenance, dedup, or review-status columns; **no** per-user "seen" tracking.
- **Sourcing:** OpenTDB (`fetch:trivia`/`:max`), The Trivia API (**Food only** — hardcoded), 222 hardcoded seed, bulk import/export. Dedup = normalized-text compare that **loads the whole table into memory per check** (won't scale).
- **Serving:** `getRandomQuestion` / `pickDuelQuestionIds` pick **purely at random** — nothing prevents a user re-seeing the same question.
- **AI:** none — no LLM SDK/keys/code.
- **Admin:** a `POST /api/admin/trivia/questions/bulk` endpoint (≤100) + `bulkTriviaQuestionsSchema` already exist.

### Goal
Make the pool **bigger, fresher, and non-repetitive**, with a safe path to **AI-generated** questions. Three components, phased fix-first:
1. **Bulk-import expansion + dedup hardening + per-user no-repeat** (no AI risk — the fast relief).
2. **Two-model AI generation** via Claude + Codex **subscriptions** (CLIs), with cross-verification and a tiered publish gate.
3. **Engagement freshness:** global staleness rotation, themed tags, deterministic daily challenge.

---

## 2. Decisions (locked during brainstorming)

- **Two models, both generate AND cross-verify** each other; consensus required for auto-publish.
- **Tiered publish gate:** high-confidence consensus auto-publishes; borderline/disagreed → admin review queue.
- **Freshness:** all of per-user no-repeat, dedup hardening, themed packs, staleness rotation.
- **Sequencing:** one spec, three phases, fix-first.
- **`status` and `isActive` are distinct** (review-lifecycle vs admin enable/disable); **store AI `meta`**.
- **No-repeat applies to both** solo and duels.
- **Subscriptions, not API:** generation drives the **Claude Code CLI** + **Codex CLI** headlessly on a dev machine; **no SDKs/API keys** in the app. A `QuestionProvider` abstraction leaves a **hook to swap in metered APIs** server-side later.
- **Daily challenge:** deterministic, shared-by-date.
- **Pack/daily client UI** is a **separate Claude Design** task; this spec covers data + serving + admin only.

---

## 3. Schema & Data-Model Changes

### `triviaQuestions` — new columns
| Column | Type | Purpose |
|--------|------|---------|
| `source` | varchar(40) | provenance: `seed \| opentdb \| thetriviaapi \| ai:claude \| ai:gpt \| ai:consensus`. Existing rows backfilled to origin. |
| `normalizedHash` | char(64) | SHA-256 of normalized question text; **UNIQUE index**. DB-level dedup replacing the in-memory scan. |
| `status` | varchar(20) | `published \| pending_review \| rejected`, default `published`. Review lifecycle (distinct from `isActive`). |
| `lastServedAt` | timestamp (null) | global staleness rotation; set on serve. |
| `tags` | text[] (default `{}`) | themed packs (Phase 3). |
| `meta` | jsonb (null) | AI audit trail (gen model, verifier model, confidences, verdict notes). Populated only for AI questions. |

**Serving invariant:** a question is servable iff `isActive = true AND status = 'published'`.

### New table `user_question_history`
`userId, questionId` (composite PK) · `timesSeen int` · `lastSeenAt timestamp`. Upserted whenever a question is served to a user (solo or duel). Backs per-user no-repeat + per-user staleness. Indexed by `userId`.

### Migration
Edit `shared/schema.ts`, `npm run db:push`. Backfill `normalizedHash` (compute from existing text) and `source` (infer: 222 seed set → `seed`, rest → best-effort or `opentdb`) before adding the UNIQUE index; resolve any pre-existing duplicates by keeping the oldest.

---

## 4. Phase 1 — Bulk import + dedup hardening + per-user no-repeat (no AI)

### 4.1 Dedup hardening
- Backfill `normalizedHash`; add UNIQUE index.
- All insert paths (`fetchTriviaFromAPI`, `fetchTriviaFromTheTriviaAPI`, bulk import, admin create) switch to `insert(...).onConflictDoNothing({ target: normalizedHash })`.
- `triviaDeduplication.isDuplicate` becomes a single-row hash lookup (or is retired in favor of the constraint). No more whole-table loads.

### 4.2 Bulk-import expansion
- Run `fetch:trivia:max` (OpenTDB, exhaustive across the 21 mapped categories).
- **Extend `fetchTriviaFromTheTriviaAPI` beyond Food:** it currently hardcodes `food_and_drink`. The Trivia API exposes ~12 categories (science, history, geography, music, film/tv, sport_and_leisure, society_and_culture, etc.). Map them to our 15 interests and fetch all. **Biggest single volume lever** — mostly a mapping/config change.
- All imports flow through hardened dedup; set `source` + `status='published'`.
- Add per-category **target floors** to `trivia:stats` (warn when an interest×difficulty cell is below `MIN_PER_CELL`) so coverage gaps are visible and feed Phase 2 targeting.

### 4.3 Per-user no-repeat serving
- `getRandomQuestion` (solo) and `pickDuelQuestionIds` (duels) exclude questions in the caller's `user_question_history`; when a category is exhausted, recycle oldest-seen (`ORDER BY lastSeenAt ASC`).
- Each served question upserts `user_question_history` (duels: at duel-creation, against the challenger's history).
- **Selection becomes SQL** (`ORDER BY random() LIMIT n` with a `LEFT JOIN user_question_history ... WHERE h IS NULL` filter), replacing `SELECT *`-then-pick-in-JS, so the bigger pool + exclusion don't regress latency.

---

## 5. Phase 2 — Two-model AI generation (subscription CLIs)

**Generation is a local, developer-run workflow** (the deployed server has no subscriptions/CLIs). The app only ingests results.

### 5.1 Provider abstraction (the metered-API hook)
```
interface QuestionProvider {
  name: string;                               // 'claude' | 'gpt'
  generate(spec): Promise<RawCandidate[]>;    // produce candidates
  verify(candidate): Promise<Verdict>;        // {approve, confidence, issues[]}
}
```
- Implementations now: `ClaudeCliProvider` (`claude -p "<prompt>" --output-format json`, subscription-backed), `CodexCliProvider` (`codex exec "<prompt>"`, ChatGPT subscription).
- **Hook:** the same interface admits a future `ApiProvider` (Anthropic/OpenAI SDK + key) so generation could run server-side later with no caller changes.

### 5.2 Pipeline (local, in `scripts/` + `server/aiQuestionGenerator.ts`)
1. **Target** thin (interest × difficulty) cells from Phase 1 coverage floors (+ optional theme tag).
2. **Generate** — both providers produce candidates to a strict JSON schema (question, correctAnswer, 3 wrongAnswers, interest, difficulty, explanation).
3. **Cheap pre-checks (no model cost):** structural validation (exactly 3 wrongs, lengths, correct≠wrongs, no dup options) + `normalizedHash` dedup against pool and within batch.
4. **Cross-verify** — each surviving candidate is verified by the *other* provider (correct answer factually right? only-correct option? distractors clearly wrong? right difficulty/category?) → structured `Verdict`.
5. **Tiered classification → output:**
   - both approve, confidence ≥ `AI_PUBLISH_CONFIDENCE` → `status='published'`, `source='ai:consensus'`.
   - disagree or below threshold → `status='pending_review'`.
   - both reject → dropped (optionally written to a rejected log for prompt tuning).
   - all verdicts + confidences captured in `meta`.
6. **Output:** a validated JSON batch in `data/` (existing export/import shape) for import.

### 5.3 App side (the only deployed-server changes)
- **Import path:** load AI JSON batches, insert with `source`/`status`/`meta`, dedup via `normalizedHash`. Reuse/extend the existing bulk-import + a script `scripts/import-ai-trivia.ts`.
- **Admin review queue:** extend admin trivia endpoints with a `status` filter and **approve / reject / edit** actions on `pending_review`, surfacing both providers' verdicts from `meta`. Engineered into the existing admin panel (internal/utilitarian — not Claude Design).
- All model output is zod-validated + `sanitizeText`'d before insert (untrusted output).

### 5.4 Safety / cost
- No keys/secrets in the app; CLIs authed only on the dev machine.
- Batch + rate-limited (sequential CLI calls with a small delay); per-run caps on candidate counts.
- Generation never runs at request time and is never user-triggerable.

---

## 6. Phase 3 — Engagement freshness

- **Staleness rotation (global):** selection deprioritizes recently-served questions via `lastServedAt` (`ORDER BY lastServedAt ASC NULLS FIRST` blended with randomness), layered under per-user no-repeat. Set `lastServedAt` on serve.
- **Themed tags:** `tags text[]`; a pack = a tag filter. Admin-taggable; AI generation can target a theme. Composable, cheap.
- **Daily challenge (deterministic, shared-by-date):** `getDailyPack(dateUTC)` selects a fixed question set seeded by the date (stable hash of date → deterministic ids), so **everyone gets the same daily set** → comparable/shareable, dovetailing with the duels roadmap's daily challenge.
- **Out of scope here (separate Claude Design + client work):** the daily-challenge entry point and themed-pack browse UI. This spec delivers the data + selection APIs (`getDailyPack`, tag-filtered selection) only.

---

## 7. Cross-Cutting Concerns

### 7.1 Error handling
- CLI process failure/timeout → retry once, then skip that candidate/cell; partial batches write what passed.
- Malformed model JSON → zod-validate; drop bad candidates; **never insert unvalidated output**.
- Import idempotency → `normalizedHash` UNIQUE + `onConflictDoNothing` makes re-import safe.

### 7.2 Testing
- **Unit:** `normalizedHash`/dedup; no-repeat + staleness selection SQL; tiered-classification logic (given verdicts → status); structural validators; daily-pack determinism (same date → same ids).
- **Integration (Vitest + supertest):** import path sets source/status/meta correctly; admin review-queue endpoints (approve/reject/edit + status filter, authz); no-repeat serving across solo + duel; servability invariant (pending/rejected never served).
- **CLI orchestration:** tested against **captured/mocked CLI output fixtures** — never call live subscriptions in tests.

### 7.3 Config (env / constants)
`MIN_PER_CELL` (coverage floor), generation batch sizes + per-run cap, CLI commands/model flags, `AI_PUBLISH_CONFIDENCE` threshold, `DAILY_PACK_SIZE`, no-repeat recycle behavior.

### 7.4 Documentation (per CLAUDE.md)
`docs/01_development/06_api_and_websocket.md` (admin review-queue endpoints), `docs/04_database/02_schema_and_tables.md` (new columns + `user_question_history`), `docs/01_development/02_repo_structure.md` (new files), a **generation runbook** (CLI prereqs + how to run a batch + review), `CLAUDE.md` (new scripts/config). Reflect in the trivia/duels KB sections.

---

## 8. Reuse Map

| Need | Reuse | Build |
|------|-------|-------|
| Insert/dedup | `bulkCreateTriviaQuestions`, `triviaDeduplication` | `normalizedHash` + UNIQUE + onConflict |
| Sourcing | `fetchTriviaFromAPI`, `fetchTriviaFromTheTriviaAPI` | extend TheTriviaAPI categories; coverage floors |
| Admin | existing `/api/admin/trivia/*` + `bulkTriviaQuestionsSchema` | status filter + approve/reject/edit |
| Serving | `getRandomQuestion`, `pickDuelQuestionIds`, `triviaGameEngine` | no-repeat + staleness SQL; `getDailyPack` |
| Stats | `triviaImportStats` (`trivia:stats`) | per-cell target-floor warnings |
| Generation | — | `QuestionProvider` + Claude/Codex CLI providers + orchestrator |

---

## 9. Phasing Summary

| Phase | Delivers | Risk |
|-------|----------|------|
| **1** | schema hardening, DB dedup, import expansion (OpenTDB max + all TheTriviaAPI categories), per-user no-repeat serving | low — fixes "feels limited" fast, no AI |
| **2** | local two-model (Claude+Codex CLI) generation + cross-verify + tiered publish + import + admin review queue; metered-API hook | medium — new tooling, model quality |
| **3** | staleness rotation, themed tags, deterministic daily challenge (data/serving only) | low |

---

## 10. Open Questions (carry into implementation)

1. Exact `AI_PUBLISH_CONFIDENCE` threshold + what "confidence" each CLI reliably emits — tune against a first real batch.
2. Headless invocation details for `claude -p` / `codex exec` (output format, auth assumptions) — verify against the installed CLIs at implementation time; isolate behind the providers so changes don't ripple.
3. `MIN_PER_CELL` target and total pool goal — set once Phase 1 import reveals real per-cell counts.
4. Whether rejected AI candidates are persisted (prompt-tuning corpus) or discarded — default discard, revisit.
