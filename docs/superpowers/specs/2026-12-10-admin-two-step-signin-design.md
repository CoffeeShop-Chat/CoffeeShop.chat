# Admin two-step sign-in — design

- **Date:** 2026-12-10
- **Decided by:** the founder ("required for every admin"; screens and rules approved on the design canvas)
- **Screens:** design canvas "Admin two-step sign-in" (six artboards: enter code, backup code, set-up 1–3, Security dialog). The wording below is the canvas's.

## Goal

A stolen admin password is no longer enough to open the admin panel. After the password, every admin types a 6-digit code from an authenticator app (TOTP, RFC 6238). There is no switch to turn it off.

## Rules

| Rule | Value |
|---|---|
| Who | Every admin, every sign-in. An admin who has not set it up must do so before the panel opens. |
| Codes | TOTP, SHA-1, 6 digits, 30-second steps (what every authenticator app does by default). The step before and after the current one are accepted for clock drift. |
| Reuse | A code works once: the server keeps the last step accepted per admin and refuses that step or an earlier one. |
| Wrong codes | Counted together with wrong passwords in the existing `admins.failed_login_attempts`; 5 → sign-in paused for 15 minutes (the existing lock). The counter is reset only after a complete sign-in, not after the password alone. |
| Backup codes | 10, format `xxxx-xxxx` (letters and digits without look-alikes), each works once, shown once. Making new ones cancels the old ones. Stored as HMAC-SHA-256 with the server key, never in plain text. |
| Secret at rest | AES-256-GCM with `ADMIN_TWO_STEP_KEY` (32 bytes, hex) from the server's settings. Production without a valid key: admin sign-in answers 503 — it fails closed. Development and tests fall back to a fixed, logged development key. |
| Password reset | Does not remove the second step. |
| Lost phone and backup codes | `scripts/resetAdminTwoStep.ts --email …` on the server: clears the secret and codes and signs that admin out everywhere; they set it up again at next sign-in. |
| Audit | Set-up, moving to a new phone, new backup codes, signing in with a backup code and a reset are written to `admin_action_logs`. |

## How sign-in works

1. `POST /api/admin/auth/login` (email + password) creates an admin session as before, but **unfinished**: `admin_sessions.second_step_at` is null and it lasts 10 minutes. The reply says which step comes next: `step: "code"` or `step: "setup"`.
2. `requireAdmin` refuses an unfinished session (`401`, `code: "SECOND_STEP_REQUIRED"`), so nothing in the panel works with the password alone. `GET /api/admin/check-auth` reports `pendingStep`.
3. The second step finishes the same session: `second_step_at` is set and it is extended to the usual 24 hours.
   - `POST /api/admin/auth/two-step/verify` with `code` or `backupCode`.
   - Set-up: `POST /api/admin/auth/two-step/setup` returns the new secret (as text and a QR code); `POST /api/admin/auth/two-step/setup/confirm` with a code from the app switches it on and returns the 10 backup codes once.
4. In the panel (full session + CSRF), each change asks for a current code: `GET /api/admin/two-step`, `POST /api/admin/two-step/backup-codes`, `POST /api/admin/two-step/move` + `/move/confirm`.

Sessions that existed before this ships have no `second_step_at`, so every admin is signed out once and sets up at the next sign-in.

## Data

- `admins`: `two_step_secret` (encrypted), `two_step_pending_secret` (encrypted, during set-up or a move), `two_step_enabled_at`, `two_step_last_step`.
- `admin_sessions`: `second_step_at`.
- New table `admin_backup_codes` (`admin_id` → `admins`, cascade; `code_hash`; `used_at`).

All additions; `db:push` creates them without prompting.

## Not in scope

Remembering a device, SMS or email codes, security keys (WebAuthn), and per-admin exemptions.
