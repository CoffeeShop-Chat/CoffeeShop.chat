# Tiered Access & Voice Monetization — Design

- **Status:** Draft for review (idea validated in brainstorming; not yet planned or implemented)
- **Date:** 2026-07-03
- **Scope:** Access-tier boundaries, an 18+ posture, a new payment-gated voice entitlement, and risk-based text anti-abuse. Pro integration included.
- **Not in scope:** The text-moderation pipeline's internals, the abuse-heuristics model's tuning, and the SMS/payment vendor selection (each is its own follow-up).

---

## 1. Context

GeoWhisper (CoffeeShop.chat) is a location-based **anonymous** social chat app. Today, an anonymous session (`POST /api/users/anonymous`) can do almost everything: text-DM anyone, play trivia solo/vs bots/vs humans, duel humans matched by geolocation, create local posts/comments, and browse the nearby-people discovery feed. Only **friends** and **Beans purchase** require a registered (email-verified) account; only **Ghost Mode** requires Pro. There is **no age gate** anywhere — `ageRange` is optional profile metadata, never validated. There is **no phone/SMS** integration.

The product decision that triggered this design: **open the app to all ages.** That creates a legal exposure — minors interacting with adult strangers on a surface the platform cannot technically prevent — across a high-risk feature set (stranger contact + geolocation + P2P voice).

## 2. The problem, framed honestly

The initial instinct was: keep trivia open to everyone, but require **phone registration to talk to other users**, to reduce the minor-safety risk.

Critical analysis dismantled that framing:

- **A phone number does not verify age.** A minor can complete an SMS OTP (own phone, a parent's, or a $0 VoIP number). Phone-gating chat adds friction and an identity trail; it does not keep minors out of chat.
- **The gate was drawn too narrowly.** "Chat" is not the only stranger-contact surface — human duels (+ the Add-Friend button on duel results), local posts/comments, and the discovery feed are all person-to-person vectors that route *around* a DM-only gate.
- **Phone is strong PII** on an app whose entire brand and engineering (IP pseudonymization, coordinate rounding) is built around anonymity — and SMS OTP carries real cost and toll-fraud (SMS-pumping) exposure.

The conclusion: **age compliance and anti-abuse are different problems needing different tools.** This design treats them separately.

## 3. Design principles

1. **Gate what you can't moderate; moderate what you can't gate.** Voice notes are P2P — audio never touches the server — so they are *unmoderatable*; the only available control is *who* may use them. Text DMs touch the server, so they can be governed by moderation (scanning, rate limits, reporting, logging) instead of an identity wall.
2. **The value of a verification method is proportional to what it gates.** Spend high-friction, high-cost verification only on high-value/high-risk surfaces, and only where its specific strength (identity, Sybil resistance) is actually realized.

## 4. Decisions (quick reference)

| # | Decision |
|---|---|
| D1 | Declare **18+** in TOS; require an explicit **18+ attestation** at signup (logged). |
| D2 | Minor-safety for the open surfaces rests on **attestation + text moderation + reporting/response** — consciously accepted, **pending legal sign-off**. |
| D3 | **No blanket phone or age-verification wall.** The original "phone to chat" gate is abandoned by design. |
| D4 | **Voice notes** move behind a **new `voiceUnlocked` entitlement**, set **only by a completed fiat payment** (SSLCommerz IPN) that captures a billing identity. |
| D5 | `voiceUnlocked` is **decoupled from Pro**: not granted by Bean-redemption, admin grant, or the `FREE_PRO_UNTIL` window. |
| D6 | **Text stays open** to anonymous guests, protected by rate limits + velocity caps + device attestation (where available) + moderation, with a **risk-based phone step-up** triggered only when an account trips abuse heuristics. |
| D7 | Pro must **never** bypass the 18+ attestation or the voice payment gate. |

## 4a. Launch phasing (payment deferred)

Initial public launch ships **without any payment option**; SSLCommerz is added later, gated on the traction the site gains. This splits the work into two phases and changes the launch state of two features.

> **Implemented:** the launch-safety baseline (18+ attestation at `POST /api/users/anonymous` + voice fail-closed via `hasVoiceAccess`) is implemented per `docs/superpowers/plans/2026-07-03-launch-safety-baseline.md`.

**Phase 1 — Launch (no payment). A safety + anti-abuse release:**
- **Voice notes ship OFF.** `voiceUnlocked` is set only by fiat payment, which doesn't exist yet — nothing can grant it. Rather than leave the currently-open voice feature live (which would reopen the predator→minor voice vector during the highest-risk period), voice is **gated closed** (`hasVoiceAccess()` → false for everyone) and ships dark. It turns on in Phase 2.
- **Pro features via the `FREE_PRO_UNTIL` window.** With no purchase path, run the launch window so all registered users get Pro features (Ghost Mode, etc.) free; Beans remain earnable/redeemable. This is exactly what that window was built for.
- **18+ attestation, open text, and text anti-abuse throttling** (velocity caps, rate limits, device-attestation signal) ship as designed. The SMS-based **step-up** activates when an SMS provider is wired — independent of payment, so at or after launch.
- **Text moderation + reporting** (§9) is the load-bearing prerequisite and must be ready at launch.

**Phase 2 — Monetization (when traction justifies):**
- Add SSLCommerz fiat payment + identity capture → sets `voiceUnlocked`.
- Turn voice **on** with the both-ends-paid audio rule + locked-teaser conversion loop (§7.2).
- Close the `FREE_PRO_UNTIL` window; enable real Pro/voice purchasing.

## 5. Explicitly rejected / non-goals

- **Phone-gate on all chat** — rejected: doesn't verify age; under-scopes the risk surface; imposes PII/cost/friction where its value isn't realized (the abuse-prone surface it would most help — anonymous text — sits *below* any verification tier).
- **Real age verification (ID / credit-card / age-estimation vendor)** — out of scope for this iteration. It's the only thing that would genuinely address minor access, but the product has chosen the attestation-plus-moderation posture (D2). Revisit if regulation or an incident forces it.
- **Blanket email-or-phone "verified" tier for chat** — rejected: email is free and infinite (no Sybil resistance); phone's cost isn't justified for the low-value surface it would gate here.
- **Gating text/duels/posts/discovery behind a verified account** — not done in this iteration; accepted as open under D2/D6.

## 6. The access model

Guest and Registered tiers are ≈ status quo. Two things change: a new orthogonal **`voiceUnlocked`** entitlement, and voice moving out of the general chat capability into it.

| Tier / flag | Unlocks | Obtained via |
|---|---|---|
| **Guest** (anonymous) | Solo/bot trivia, **text DMs**, human duels + Add-Friend, posts/comments, discovery | anonymous session |
| **Registered** | + friends, Beans (earn / spend / redeem) | email verification |
| **Pro** | + Ghost Mode, premium perks | fiat purchase, Bean redemption, admin grant, or free-Pro window |
| **`voiceUnlocked`** *(new, orthogonal)* | **Voice notes** (audio paid-to-paid; non-payers get a locked teaser + CTA) | **completed fiat payment only** (registered-only) |

Funnel: **Guest → Registered →** then two **parallel** paid options above Registered — **Pro** (subscription) and **Voice** (add-on). Both require a registered account, because fiat payment/ordering is registered-users-only. Voice does **not** require Pro and Pro does **not** grant voice. Each step adds value and (from Registered up) accountability.

## 7. Detailed design

### 7.1 Age posture & 18+ attestation

- The Terms of Service state the platform is **18+**.
- Account creation requires an explicit **18+ attestation** (a checkbox, not pre-ticked), recorded with a timestamp on the user row (e.g. a new `ageAttestedAt` column). This is the platform's primary, and deliberately lightweight, minor-safety lever.
- This is a legal/consent control, not a technical guarantee. It must be paired with the text-moderation and reporting stack (§9) to be defensible, and **requires legal sign-off** before launch.

### 7.2 The `voiceUnlocked` entitlement (the crux)

> **Launch note:** payment doesn't exist at initial launch, so `voiceUnlocked` has no grantor and voice ships **disabled** (§4a). This section describes the Phase-2 behavior once SSLCommerz is wired.

Voice is the highest-risk, *unmoderatable* medium; per Principle 1 the only control is *who* may use it, and fiat payment is the strongest identity signal available (especially NID-linked mobile-banking rails via SSLCommerz).

- Introduce a **new entitlement flag** (working name `voiceUnlocked`) on the user, **separate from `tier`/`isPro`**.
- It is set **only** by a **completed fiat payment** confirmed through the **SSLCommerz IPN callback** (`POST /api/payments/sslcommerz/ipn`, already the verified source of truth for crediting Beans) — the same trust path that credits Beans, extended to also capture a durable **billing-identity linkage** and set `voiceUnlocked`.
- It is **explicitly NOT granted** by: Bean redemption (`POST /api/me/pro/redeem` — earned in-game, no fiat, no identity), admin grant (`POST /api/admin/users/:id/pro` — no payment), or the `FREE_PRO_UNTIL` launch window (no payment). These are all no-identity paths to Pro; gating voice on Pro-ness would defeat the identity rationale.
- Because fiat payment/ordering is registered-users-only (as Beans purchase already is), **`voiceUnlocked` implies a registered account** — an anonymous guest can never hold it.
- **Audio flows paid-to-paid only.** A voice note's *audio* transfers only when **both** participants hold `voiceUnlocked`; the P2P connection is completed solely between two payment-verified users, so everyone who actually *hears* voice is identity-captured. This preserves the minor-exclusion property — payment is the one friction a minor usually can't cross (the 18+ attestation is a click; an email is trivial).
- **Locked-teaser conversion loop.** A paid sender *may* initiate a voice note to a non-paying user, but the server (which mediates the `voiceNote*` handshake) does **not** complete the P2P connection. The receiver instead gets a locked placeholder + purchase CTA — e.g. *"🔒 [Sender] sent you a voice note — unlock to listen."* **No audio transfers.** This surfaces the feature to non-payers as a high-intent, named-sender conversion trigger *without* delivering unmoderatable audio to an unidentified (possibly-minor) recipient. Implemented as a "voice locked" variant of the existing `voiceNoteUnavailable` relay signal.
- **Enforcement is at the signaling layer**, checked against `voiceUnlocked` (**not** `isPro()`/`hasProAccess()`): *initiating* voice requires the sender hold `voiceUnlocked`; the *audio relay* completes only if the receiver also holds it; a receiver without it gets the teaser. The `audioData` message path is gated the same way.

**Accepted caveats (documented, not solved):**
- **Payment ≠ age.** A paying user can still be a minor; voice-behind-payment yields a *traceable* voice user, not an *adult* one.
- **Monetization optics.** Charging for access to the one channel the platform admits it cannot moderate reads badly in an incident ("profited from a known-unmoderatable risk surface"). The captured identity is the justification and must be real (fiat + IPN-verified), and the *why* must be documented.
- **Voice safety is purely reactive:** payment-identity deterrence + user reports → ban + law-enforcement handoff. There is no proactive moderation of voice content and cannot be.

### 7.3 Text anti-abuse & risk-based phone step-up

Text is open to guests (D6). Anti-abuse is layered at the **guest layer**, where the abuse actually happens — not at a verification tier above it:

1. **Rate limits + new-account velocity caps** — reuse `server/security.ts` limiters; cap the number of **distinct strangers** a fresh anonymous account may DM per day.
2. **Device attestation where available** — Play Integrity (Android) / App Attest (iOS) already exist (`server/attestation.ts`, `playIntegrityVerifier.ts`, `appAttestVerifier.ts`) for Bean earning. Reuse as a no-PII trust signal. *Caveat: mobile-only — does not cover web text; it is a supplement, not the whole answer.*
3. **Text moderation + reporting** — the load-bearing control (§9).
4. **Risk-based phone step-up** — an account that trips **abuse heuristics** (DM velocity, report volume, device-attestation failure) is challenged for **one-time phone verification** before it may continue DMing strangers. This is **not** a blanket wall — it spends phone's Sybil/accountability value only on suspected bad actors, at ~1% of the cost/friction/PII of blanket phone. SMS toll-fraud defenses still apply, but volume is low because the challenge is rare.

### 7.4 Pro integration & guardrails

- Pro remains: Ghost Mode + premium perks, obtained via fiat / Bean-redeem / admin / free-window.
- **Voice is a paid add-on SKU**, orthogonal to the Pro subscription — a third monetization lever alongside Pro and Beans. (Product may choose to bundle "Pro + voice" commercially, but the *entitlement* stays payment-derived per §7.2.)
- **Hard guardrails:**
  - Pro must **never** bypass the 18+ attestation.
  - Pro-ness must **never** unlock voice (only fiat payment does).
  - `FREE_PRO_UNTIL` is scoped to **registered users** for feature access and must **not** set `voiceUnlocked`.

## 8. Privacy & data handling

This design adds two PII categories to an anonymity-branded app; both need a deliberate minimization posture (consistent with `docs/08_security/04_privacy_and_gdpr.md`):

- **Phone (step-up):** verify once, then set a flag. Prefer storing a **salted hash** for reuse/velocity detection rather than the raw number; define a retention window; document lawful basis. Do not attach phone to profile or expose it anywhere.
- **Payment identity (voice):** store the **minimal linkage** needed to prove a fiat payment occurred and to respond to law enforcement (a payment/transaction reference + the `voiceUnlocked` grant), **not** card data (PCI stays with SSLCommerz). Define retention and access controls.
- Neither datum enters logs (the existing PII-in-logs prohibition and IP pseudonymization apply).

## 9. Load-bearing dependencies (must be built/funded before launch)

1. **Text moderation + reporting + LE-response pipeline** — CSAM/grooming detection on server-visible text, a real reporting flow with evidence capture, and a law-enforcement response process. D2 rests on this; if it isn't built, "we moderate text" is a claim that can't be backed.
2. **Abuse-heuristics engine** — the velocity/report/attestation signals that trigger the §7.3 step-up.
3. **SMS step-up infrastructure** with toll-fraud (SMS-pumping) defenses — low volume, invoked only on signal.
4. **SSLCommerz fiat → `voiceUnlocked` + identity-capture wiring** — extend the existing IPN handler.

## 10. Residual risks & honest scorecard

- **Does:** puts the strongest identity/traceability control on voice (the unmoderatable channel); applies cheap, targeted identity to text abusers only; yields clean, layered monetization *with* a built-in conversion loop (the locked-teaser CTA surfaces voice to non-payers without exposing audio); is a **small build** (existing tiers + one new entitlement + step-up + moderation), not a phone-auth subsystem.
- **Does not:** verify age anywhere; keep minors off text, discovery, duels, or voice; substitute for legal sign-off.
- **Identity-control asymmetry (accepted):** the strongest control (payment) sits on the *smallest* surface (voice) and the weakest (attestation + moderation, plus step-up) on the *largest* (text). Defensible under Principle 1, but a regulator will ask why the identity gate is on voice and not on the higher-volume channel — hence D2's legal-sign-off requirement.

## 11. Existing-code touchpoints (for the eventual plan — indicative, not a plan)

- `shared/schema.ts` — new columns on `users`: `ageAttestedAt` (attestation), `voiceUnlocked` (+ payment-identity linkage table/columns), any step-up phone-hash/verification state.
- `server/entitlements.ts` — add a `hasVoiceAccess(user)` check distinct from `isPro()`/`hasProAccess()`; keep `FREE_PRO_UNTIL` out of it.
- `POST /api/users/anonymous` (`server/routes.ts` ≈1294) — capture the 18+ attestation at creation.
- Voice paths — WebSocket `voiceNote*` signaling handlers + any `audioData`/`sendMessage` voice path (`server/routes.ts`) gate on `hasVoiceAccess`; when the receiver lacks it, emit a locked-teaser signal (a variant of `voiceNoteUnavailable`) + purchase CTA instead of relaying the P2P offer.
- `POST /api/payments/sslcommerz/ipn` (payment/bean purchase routes) — on verified fiat payment, set `voiceUnlocked` + capture identity linkage.
- `server/security.ts` — new-account DM-velocity/distinct-stranger caps; step-up trigger integration.
- `server/attestation.ts` + verifiers — reuse device-attestation signal as an abuse-heuristic input.
- Text DM path `POST /api/messages` (`server/routes.ts` ≈3011) — velocity accounting + step-up enforcement.
- Client/mobile — 18+ attestation UI at signup; voice-locked affordance + purchase entry; step-up phone-verification flow.

## 12. Open questions / follow-ups

- **Abuse-heuristic thresholds** — what velocity/report counts trigger step-up? (Own tuning task; start conservative, measure.)
- **Text-moderation vendor/approach** — build vs. buy; CSAM hash-matching obligations.
- **Payment-rail identity strength** — bKash/Nagad (NID-linked, strong) vs. bare cards (weaker, stealable); does identity strength vary the `voiceUnlocked` grant?
- **Retention windows** for the phone hash and payment-identity linkage.
- **Legal sign-off** on the D2 posture and the §10 asymmetry — a gating prerequisite, not a follow-up.

## 13. Documentation impact (per CLAUDE.md)

On implementation, update: `docs/01_development/06_api_and_websocket.md` (voice gate, step-up, IPN change), `docs/08_security/` + `docs/08_security/04_privacy_and_gdpr.md` (new PII: phone hash + payment identity; 18+ attestation), the entitlements/Pro notes, `CLAUDE.md` (new env vars / entitlement), and the due-diligence scorecard.
