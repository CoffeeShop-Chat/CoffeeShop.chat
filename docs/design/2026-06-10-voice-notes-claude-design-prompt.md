# Claude Design Prompt — P2P Voice Notes (3 affordances)

> Hand this to **Claude Design**. Engineering (Claude Code) has already built and wired the P2P voice-note flow end-to-end; this prompt requests **only the visual design** for the three new affordances. It continues the existing Café Quotidien export.

---

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design — do not restyle or redesign anything that already exists, and do not introduce any new theme, tokens, fonts, or components beyond what the system already provides.**

### Source of truth (continue from this exact export)
`/path/to/CoffeeShop_from_claude_design_20260530_v2`

- Design language: **"Café Quotidien"** — warm paper tones, deep espresso ink, a single terracotta "crema" accent; stamped generative avatars; first-class light **and** dark mode.
- Typefaces: **Bricolage Grotesque** (display), **Geist** (body/sans), **JetBrains Mono** (utility/mono).
- Reuse the existing primitives and tokens exactly: the `<Phone>` frame, `<TabBar>`, the `<I name=…>` icon wrapper (per `handoff/icons.md` → lucide map), `<StampAvatar>`, the `cs-btn primary|ghost|secondary`, `cs-stamp`, `cs-tag`, `cs-body`, `h-display`, `eyebrow`, `mono` classes, and the CSS variables in `tokens.css` / `tokens-extra.css`.
- **Do not** add new colors, radii, shadows, or design tokens.
- **Do not** modify existing screens.

### What this feature is (context only — not a license to extend scope)

Real-time, online-only **peer-to-peer voice notes**. The sender records a clip (1–30 seconds), taps send, and the receiver sees a time-sensitive banner asking them to accept or decline. If accepted, the audio streams directly browser-to-browser over WebRTC and plays once — it never touches the server and cannot be replayed. The outcome is then preserved as a small no-audio marker in the chat thread. This is an ephemeral, presence-gated exchange, not a stored audio message.

The privacy framing matters for microcopy: phrases like "plays once" and the absence of any playback or waveform in the marker reinforce the ephemeral nature, but keep it understated — a single well-chosen word or icon is enough.

### Engineering reality you are designing within

Engineering has already implemented the behavior and state machine. **The three exported components must be named exactly:**

- `VoiceNoteComposerButton`
- `IncomingVoiceNoteBanner`
- `VoiceNoteMarker`

These names are how the Claude Design export maps back to the codebase. Do not rename them.

Engineering owns the state machine entirely; this prompt is **visuals only**. Do not redesign the state transitions or add new states beyond those listed below.

The mic button lives in the **chat composer row**, immediately beside the text-input send button, and is **hidden for bots** (TriviaBot, SupportBot). The banner is **app-wide and fixed** (it must float above the current tab's content). The marker is a **thread bubble** rendered inline where other message bubbles appear.

---

### Tokens to reuse

Use only the following real tokens from the system — do not invent anything (e.g. no `bg-danger`, no `text-error-label`):

**Radii:** `rounded-stamp` (6 px — preferred for chips and small badges), `rounded-full` (for circular icon buttons)

**Shadows:** `shadow-paper-1` (subtle lift, for inline elements), `shadow-paper-2` (card-level float, for the banner), `shadow-paper-3` (modal-level prominence)

**Colour roles:**
- `bg-card` / `text-card-foreground` — default surface
- `bg-primary` / `text-primary-foreground` — primary action (terracotta crema)
- `text-primary` — accent tint on icon-only controls
- `text-muted-foreground` — secondary / inactive labels
- `border-border` — default border
- `bg-destructive` / `text-destructive-foreground` — recording-active stop button
- `bg-muted` — muted chip background
- `text-success` — "sent" terminal state (green olive)
- `text-warn` — optional warm note for a connecting state
- `bg-accent` / `text-accent-foreground` — hover / light tint surface

**Typography:**
- `font-mono` with `text-xs` — status labels, elapsed timer, duration chips (JetBrains Mono)
- `font-sans text-sm` — banner body copy (Geist)
- `tracking-eyebrow` (0.16 em letter-spacing) — optional eyebrow label if needed

**Icons (lucide map):** `mic`, `square`, `loader-2`, `check`, `x`, `clock` (or `timer`), `ban` — use the `<I name=…>` wrapper per `handoff/icons.md`.

---

### STAY ON LINE — design ONLY these three surfaces, in both light and dark

---

#### Surface 1 — `VoiceNoteComposerButton`

A compact multi-state control in the chat composer row, beside the existing text-input send button. It must not crowd the row; the recording and status states may expand slightly rightward but must not push the text input.

**States to design:**

| State | Description | Engineering trigger |
|---|---|---|
| `idle` | Mic icon, ghost/muted — invites tap | Default; no voice note in flight |
| `recording` | Stop button (filled destructive circle) + elapsed timer e.g. `0:06` + a "cancel" affordance (small `×` or underlined text link) | User tapped mic; MediaRecorder is running |
| `busy — offering` | Spinner + label **"Waiting…"** | Offer sent; awaiting receiver accept/decline |
| `busy — connecting` | Spinner + label **"Connecting…"** | Receiver accepted; WebRTC handshake in progress |
| `terminal — sent` | Small chip: `✓ Sent` | Audio delivered and played by receiver |
| `terminal — declined` | Small chip: `Declined` | Receiver tapped Decline |
| `terminal — unavailable` | Small chip: `Unavailable` | Receiver is offline when offer is sent |
| `terminal — failed` | Small chip: `Couldn't connect` | WebRTC connection failed (e.g. UDP blocked) |

Notes:
- Terminal chips auto-dismiss after a short interval (engineering handles the timing); design them as small `rounded-stamp` chips with `font-mono text-xs`.
- The "cancel" affordance in `recording` state is a secondary action — keep it visually subordinate to the stop button. A small inline `×` icon button or a `font-mono text-xs underline` link are both acceptable; choose whichever fits the composer row without competing with the send button.
- No audio waveform or level visualizer is required. An animated pulse or ring on the stop button is acceptable as a lightweight recording indicator, but is not required.
- The idle mic icon should read as an invitation, not a distraction — `text-muted-foreground` at rest, brightening on hover/active.

---

#### Surface 2 — `IncomingVoiceNoteBanner`

A fixed, app-wide floating banner — it appears regardless of which tab the receiver is on. It should feel urgent and dismissible without being alarming. It is centred horizontally at the top of the viewport (above the tab bar / nav).

**States to design:**

| State | Description |
|---|---|
| `incoming` | Sender's username + "voice note · Xs" duration + **Accept** button (primary) + **Decline** button (ghost/outline) |
| `connecting` | "Connecting…" — no action buttons; a loading indicator |
| `playing` | "Playing…" — no action buttons; a gentle indicator that audio is live |

Notes:
- `bg-card`, `border-border`, `shadow-paper-2`, `rounded-stamp` — match the existing toast/popover aesthetic.
- The `mic` icon should anchor the left side of the banner so the context is immediately clear at a glance.
- **No audio waveform or visualizer** is needed in any state of this banner.
- The banner disappears automatically when the exchange resolves; design it as self-contained (no explicit close/dismiss button needed, though one may be appropriate for the `incoming` state alongside Decline).
- The `incoming` state must show the **sender's username** (not just "someone"), since the offer is directed. Use the existing `cs-body` / `font-sans text-sm` type style for the username + duration label.
- The 30-second no-answer timeout is handled by engineering. You do not need to design a countdown.
- Show the banner at **mobile (~390 px) width** and at **desktop width** (at least ~640 px) to prove it sits correctly in both contexts.

---

#### Surface 3 — `VoiceNoteMarker`

An inline thread bubble that persists in the chat after the exchange resolves. It replaces a normal text message bubble for that position in the thread. It is compact — it should read as a status line, not a playback control.

**States to design:**

| State | Description | Tone |
|---|---|---|
| `accepted` | `🎤 Voice note · Xs` (duration shown) | Full-opacity foreground — delivered, played |
| `declined` | `🎤 Voice note · declined` | Muted (`text-muted-foreground`) |
| `missed` | `🎤 Voice note · missed` | Muted (`text-muted-foreground`) |

Notes:
- Use the `mic` lucide icon (via `<I name="mic">`) rather than a literal emoji; `h-3.5 w-3.5` size is correct.
- `font-mono text-xs` for all three variants — it reads as a system event, not a message.
- `accepted` should feel delivered and resolved (use `text-foreground`); `declined` and `missed` should feel settled-and-gone (use `text-muted-foreground`). No colour emphasis needed for declined/missed.
- No replay affordance. No play button. This is a no-audio outcome marker only.
- Show both the **sent** and **received** sides of the thread (the marker appears in both participants' views; the sender sees it as confirmation, the receiver as a record).
- Show all three outcome variants stacked in a short example thread.

---

### Explicitly OUT OF SCOPE — do NOT design these

- Any audio waveform, equaliser bar, or level visualiser anywhere.
- A replay or playback affordance on the marker (audio plays once via the banner; it is gone).
- Any modal or sheet for recording — the composer button is the entry point, no overlay needed.
- The chat bubble, message list, or composer row themselves (already designed — only slot the new controls into existing layouts).
- The discover-row, duel screens, profile, friends list, or any other screen.
- Any notification or push-notification treatment for missed voice notes (out of scope for this phase).

---

### Data / states contract (use these real values — do not invent fields)

- **Sender username** in the banner: a string like `"Aria"` (anonymous username from the existing user system).
- **Duration**: an integer 1–30 (seconds), displayed as e.g. `8s` or `0:08` — choose one format and apply it consistently across the banner and the marker.
- **Component export names** (must match exactly): `VoiceNoteComposerButton`, `IncomingVoiceNoteBanner`, `VoiceNoteMarker`.
- Microcopy is fixed as shown above (e.g. "Waiting…", "Connecting…", "declined", "missed", "Couldn't connect") — do not rewrite it; only style it.

---

### Deliverables

1. **`VoiceNoteComposerButton`** — all 8 states listed above, in both light and dark, shown in the context of the composer row (text input + send button visible alongside).
2. **`IncomingVoiceNoteBanner`** — all 3 states in both light and dark, at mobile (~390 px) and desktop (~640 px+) widths.
3. **`VoiceNoteMarker`** — all 3 outcome variants in both light and dark, shown in a short example thread (both sent and received sides).
4. A short note on any microcopy or icon choices that required a judgment call, so engineering can confirm before the export is used.
