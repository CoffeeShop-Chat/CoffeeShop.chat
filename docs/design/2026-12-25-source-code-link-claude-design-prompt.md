# Claude Design Prompt — Source code link (mobile + web)

> Handed to **Claude Design** on 2026-12-25, before anything was built, at the founder's request.
> Engineering owns the behaviour; this prompt asked for **only the visual design**.
>
> **Status (2026-12-25):** designed (light and dark), approved, and **implemented**: the
> Settings row and its no-link state, the welcome screen's line, and the web marketing footer.

## Why this exists

The code is published under AGPL-3.0, which expects people who use a server over the network to
be offered its source. A visible link is the simplest way to meet that, and it fits what the
product promises: an anonymous chat app asks for trust, and "here is exactly what runs" is a
stronger claim than a privacy page. The repository is already public, so the link exposes
nothing new.

## Prompt to Claude Design

You are extending an existing, approved design system. **Continue the current design. Do not
restyle anything that exists, and do not introduce new tokens, fonts or components.**

### Source of truth
- Design language: **"Café Quotidien"**, light and dark. Token sheets:
  `docs/design/2026-07-11-mobile-auth-tokens.md`, `docs/design/2026-07-15-mobile-tabs-tokens.md`.
- Reuse the existing Settings row, the mono eyebrow, and the web marketing footer.

### The engineering reality you're designing within
- The app can talk to servers run by other people, and a modified server must point to its
  **own** code. So the address comes from the server, and the app shows that server's host.
- A server may give no address. The app must be able to say so.
- The link opens the browser; it never opens inside the app.
- The welcome screen is the start of sign-up; nothing there should pull a newcomer away.

### STAY ON LINE: design ONLY these, light and dark
1. **Settings**: where the link lives and how the row reads.
2. **A server that gives no link**: the same place, saying so.
3. **Welcome screen**: whether and how open source is mentioned.
4. **Website**: where the link sits.

### Explicitly OUT OF SCOPE
- A banner, badge or onboarding step about open source.
- An "About this server" screen, a licences screen, or a contributors list.
- The repository's own pages.

## What came back, and what was built

- **Settings → About**: a `Source code` row with `AGPL-3.0 · <host>` under it and an
  open-outside mark in place of the chevron.
- **No link**: the row stays, reads `Not provided by this server` in the warn tone, and cannot
  be tapped. Hiding it would hide exactly the case a visitor should know about.
- **Welcome**: one mono line, `open source · AGPL-3.0`. Not a link. Shown only when the server
  publishes its source.
- **Website**: `Source code` in the marketing footer with the licence beside it; nothing when
  the server gives no link.

One difference from the canvas: the canvas drew the About group with Terms, Privacy and the app
version in a new order. The existing About group already held those three; the row was added
to it after Privacy Policy and nothing else was moved.
