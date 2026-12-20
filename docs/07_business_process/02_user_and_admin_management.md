# User and Admin Management

This document covers how admin accounts are created, the two roles and their permissions, the admin panel's address (a server setting), account security mechanics, and ongoing maintenance tasks. All details are verified against `scripts/createAdmin.ts`, `server/adminAuth.ts`, `server/adminRoutes.ts`, and `shared/schema.ts`.

For authentication and session security details see `../08_security/03_authentication_and_authorization.md`.

---

## 1. Admin Account Creation

Admin accounts are fully independent of regular user accounts. Each admin has a dedicated email-and-password credential stored in the `admins` table; there is no dependency on Replit Auth or the regular user authentication flow.

### 1.1 Running the Create-Admin Script

The `scripts/createAdmin.ts` script is the only supported way to provision new admin accounts. Run it with `tsx` from the repository root:

```bash
# Minimal — generates a cryptographically secure 16-character password
npx tsx scripts/createAdmin.ts --email admin@example.com

# Explicit password (must meet complexity requirements — see section 3)
npx tsx scripts/createAdmin.ts --email admin@example.com --password "YourPassword123!"

# Create a moderator instead of a super_admin
npx tsx scripts/createAdmin.ts --email moderator@example.com --role moderator

# Skip sending a welcome email (useful when SMTP is not yet configured)
npx tsx scripts/createAdmin.ts --email admin@example.com --no-email
```

Replace `admin@example.com` and `YourPassword123!` with real values. **Never commit credentials to source control.**

**What the script does:**

1. Validates the email format and checks that no admin with that email already exists.
2. Generates or validates the password.
3. Creates a stub row in the `users` table (required by the schema's foreign-key constraint; the stub username is `admin_<timestamp>`).
4. Inserts a row into `admins` with `must_change_password = true` when the password was auto-generated, or `false` when an explicit password was supplied.
5. If SMTP is configured and `--no-email` was not passed, sends a welcome email containing the credentials.

The terminal output shows the generated password exactly once. Copy it immediately — it cannot be retrieved later.

**Prerequisites:**

- `DATABASE_URL` must be set in the environment.
- Database migrations must have been applied.

### 1.2 Welcome Email

A welcome email is sent automatically if SMTP environment variables are configured. Set the following in your `.env` file:

```
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=your-smtp-user@example.com
SMTP_PASS=<app-specific-password>
SMTP_FROM=noreply@yourapp.com
APP_URL=https://your-app-url.com
```

Supported providers: Gmail (use an app-specific password after enabling 2FA), SendGrid, AWS SES, Mailgun.

---

## 2. Admin Roles

Two roles are defined in `ADMIN_ROLES` in `shared/schema.ts`: `super_admin` and `moderator`. The default when `--role` is omitted is `super_admin`.

### 2.1 Capability Matrix

| Capability | `super_admin` | `moderator` |
|---|:---:|:---:|
| Review and dismiss user reports | Yes | Yes |
| Ban / unban users | Yes | Yes |
| Delete posts | Yes | Yes |
| Manage bug reports and feature requests | Yes | Yes |
| Manage trivia questions (create / update / soft-delete) | Yes | Yes |
| Hard-delete trivia questions (permanent) | Yes | No |
| Delete regular user accounts | Yes | No |
| Delete moderator admin accounts | Yes | No |
| Delete other super_admin accounts | No | No |
| Self-deletion | No | No |

Role enforcement is implemented in `server/adminAuth.ts`. The `requireAdmin` middleware validates the session; `requireRole('super_admin')` is applied to destructive operations. Super admins bypass all role checks.

### 2.2 Checking the Admins Table

```sql
SELECT email, role, last_login, created_at FROM admins ORDER BY last_login DESC;
```

---

## 3. Password Requirements

All admin passwords — whether set via the script or changed in-panel — must satisfy:

- At least 12 characters
- At least one uppercase letter (A–Z)
- At least one lowercase letter (a–z)
- At least one digit (0–9)
- At least one special character: `!@#$%^&*()_+-=[]{};<>?`

Passwords are hashed with bcrypt at 12 salt rounds. Auto-generated passwords are 16 characters produced by `generateSecurePassword()` in `server/passwordUtils.ts`.

### 3.1 Second sign-in step (required for every admin)

After the password, every admin types a 6-digit code from an authenticator app (any free one: Google Authenticator, Microsoft Authenticator, 2FAS, Aegis, Passwords on iPhone). There is no way to turn it off.

- **First sign-in:** the panel shows a QR code (or a key to type), asks for one code to check it works, then shows 10 backup codes once. Keep them away from the phone, for example in a password manager.
- **Every sign-in:** password, then a code. A code works once. Five wrong codes or passwords in a row pause sign-in for 15 minutes.
- **In the panel, Security** (header): how many backup codes are left, **Make new codes** (the old ones stop working) and **Move to a new phone**. Both ask for a code from the current app.
- **Lost phone:** sign in with a backup code. With no backup codes left, someone with server access runs the reset ([Runbook RB-11](../05_operations/02_runbooks.md)).
- A password reset does not remove the second step.

---

## 4. Admin Panel URL

The admin panel's address is a server setting, `ADMIN_PANEL_PATH` (default `/admin`; one path segment of letters, digits, `-` and `_` — anything else keeps the default, and the startup log says so without printing the value). An operator who sets their own value keeps it out of everything a visitor receives:

- The client bundle contains no admin address. The server adds a `<meta name="admin-panel-path">` tag only to the page it serves **at** that address (`server/adminPanelPath.ts`); the router reads it (`client/src/lib/adminPanelPath.ts`) and registers the admin routes only then. On every other page there are no admin routes, so a wrong guess lands on the normal "not found" page.
- `robots.txt` does not list it. Admin pages are kept out of search engines with an `X-Robots-Tag: noindex, nofollow` header and a matching `<meta name="robots">` tag instead.
- Emailed admin links (password reset, welcome) and `scripts/createAdmin.ts` build their URLs from the same setting.

This is a small hurdle against automated scanning, **not** access control: an address leaks through browser history, screenshots and shared links. The admin password, the account lockout and the login rate limit are the real protection. Changing the value needs a restart, and links in admin emails sent before the change stop working.

With `<ADMIN_PANEL_PATH>` standing for the value in force, the routes registered in `client/src/App.tsx` are:

| Path | Purpose |
|---|---|
| `<ADMIN_PANEL_PATH>`/login | Admin login page |
| `<ADMIN_PANEL_PATH>` | Admin panel (requires active session) |
| `<ADMIN_PANEL_PATH>`/reset-password | Request a password-reset email |
| `<ADMIN_PANEL_PATH>`/reset-password/:token | Complete reset with token |

Both the login and panel pages inject a `<meta name="robots" content="noindex, nofollow">` tag at mount time to prevent search-engine indexing.

---

## 5. Login and Session Flow

### 5.1 Authentication

Admin login is handled by `POST /api/admin/auth/login`. On success:

1. A 64-character hex session token is generated with `crypto.randomBytes(32)`.
2. A row is inserted into `admin_sessions` with `expires_at = NOW() + 24 hours`.
3. The token is set as an `httpOnly`, `Secure` (production), `SameSite=Strict` cookie named `adminSessionToken`.
4. The response body includes `mustChangePassword`; if `true`, the client redirects to `<ADMIN_PANEL_PATH>`?changePassword=required and the password-change modal opens immediately.

### 5.2 Session Validation

Every admin API route passes through the `requireAdmin` middleware (`server/adminAuth.ts`), which reads the `adminSessionToken` cookie, looks up the session in `admin_sessions`, and attaches `{ id, userId, role }` to `req.admin`. An invalid or expired cookie is cleared and a 401 is returned.

### 5.3 Logout

`POST /api/admin/auth/logout` deletes the session row from `admin_sessions` and clears the cookie.

---

## 6. Account Lockout

After **5 consecutive failed login attempts** the account is locked for **15 minutes** (`lockedUntil = NOW() + 15 minutes`). During a lockout the login endpoint returns HTTP 403 with the remaining lock time in minutes.

The login form (`adminLogin.tsx`) shows the remaining attempts after each failed attempt and displays the lock duration once the account is locked.

To manually unlock an account via the database:

```sql
UPDATE admins
SET failed_login_attempts = 0, locked_until = NULL
WHERE email = 'admin@example.com';
```

On a successful login, `failed_login_attempts` is reset to 0 and `last_login` is updated.

---

## 7. Forced Password Change on First Login

When `must_change_password = true` on the admin record (set automatically for auto-generated passwords), logging in redirects the browser to `<ADMIN_PANEL_PATH>`?changePassword=required. The change-password modal (`ChangePasswordModal.tsx`) opens immediately and cannot be dismissed — the admin must supply their current (temporary) password and a new compliant password before accessing any other panel functionality.

`POST /api/admin/auth/change-password` verifies the current password, validates the new password's strength, re-hashes it, saves it, and sets `must_change_password = false`. The action is logged to `admin_action_logs` with action `change_password`.

---

## 8. Password Reset via Email

If an admin forgets their password they can request a reset from the login page:

1. Navigate to `<ADMIN_PANEL_PATH>`/reset-password and enter the admin email.
2. The server generates a cryptographically secure 64-character hex token, stores it in `admin_password_reset_tokens` with `expires_at = NOW() + 1 hour`, and sends a reset email.
3. The email contains a link to `<ADMIN_PANEL_PATH>`/reset-password/<token>.
4. Submitting the new password marks the token as used (`used_at = NOW()`), updates the password hash, sets `must_change_password = false`, and **invalidates all existing sessions** for that admin.

Tokens expire after 1 hour and are single-use. The endpoint always returns the same success message regardless of whether the email exists, preventing email enumeration.

If SMTP is not configured the endpoint returns HTTP 503; use the database unlock procedure above as a fallback.

---

## 9. Database Schema Reference

Key tables involved in admin management (from `shared/schema.ts`):

**`admins`**

| Column | Notes |
|---|---|
| `id` | UUID primary key |
| `user_id` | FK to `users` (schema compatibility; a stub user row is created) |
| `email` | Unique login email |
| `password_hash` | bcrypt, 12 rounds |
| `role` | `super_admin` or `moderator` |
| `must_change_password` | `true` triggers forced change on next login |
| `failed_login_attempts` | Reset to 0 on successful login |
| `locked_until` | NULL when unlocked; future timestamp during lockout |
| `last_login` | Updated on every successful login |
| `created_by` | UUID of admin who created this account (NULL for the first admin) |

**`admin_sessions`** — 24-hour sessions, one row per active session.

**`admin_password_reset_tokens`** — 1-hour single-use tokens for email-based reset.

**`admin_action_logs`** — Immutable audit trail. All admin mutations write here. IP addresses are SHA-256 hashed before storage (GDPR compliance).

---

## 10. Maintenance Queries

### Clean up expired sessions and tokens

```sql
-- Expired sessions
DELETE FROM admin_sessions WHERE expires_at < NOW();

-- Used or expired reset tokens
DELETE FROM admin_password_reset_tokens
WHERE expires_at < NOW() OR used_at IS NOT NULL;
```

### Audit recent admin actions

```sql
SELECT
  a.email,
  aal.action,
  aal.target_type,
  aal.target_id,
  aal.details,
  aal.created_at
FROM admin_action_logs aal
JOIN admins a ON aal.admin_id = a.user_id
ORDER BY aal.created_at DESC
LIMIT 50;
```

### Review accounts with failed login attempts or active locks

```sql
SELECT email, role, failed_login_attempts, locked_until
FROM admins
WHERE failed_login_attempts > 0 OR locked_until > NOW()
ORDER BY failed_login_attempts DESC;
```

---

## 11. Best Practices

- **Limit super_admin accounts.** Create only one or two; use the `moderator` role for day-to-day community moderation.
- **Use strong, unique passwords.** Use a password manager; never reuse passwords from other services.
- **Monitor `last_login`.** Accounts that have never logged in or have not logged in for an extended period should be reviewed.
- **Access reviews.** Periodically run `SELECT email, role, last_login FROM admins` to confirm that only active, known people have access.
- **Session hygiene.** Admin sessions expire after 24 hours. Log out when finished on shared or non-personal devices.

---

## 12. Cross-References

- Report review actions and ban management: `./01_moderation_workflow.md`
- Authentication security details (CSRF, cookie flags, rate limiting): `../08_security/03_authentication_and_authorization.md`

---

## 13. Spam Waves: Same Network, Bulk Ban, Network Bans

Added 2026-12-16 for open sign-up (`server/adminRoutes.ts`; all `requireAdmin` + `apiLimiter`, writes also `csrfProtection`), with screens in the admin panel (design approved 2026-12-16 from `docs/design/2026-12-16-admin-abuse-tools-design-prompt.md`).

**Using it in the admin panel (Users tab):**

1. **Find a wave.** On any row press **Same network** (also offered on the reported user in **User Reports**). A side panel lists the other accounts that signed up from the same network — created / last active, already-banned ones stamped. Switch on **"Also show accounts created within an hour"** for a second, dashed list from *any* network: a weaker signal, look before ticking. An account created before 16 December 2026 has no network on record; the panel says so and blocking is unavailable.
2. **Ban the accounts.** Tick them in the panel (or press **Select** on the Users list for a checkbox column, select-all-on-page and a bottom bar) and press **Ban selected…**. The confirm dialog lists the first five names, needs a reason, and bans permanently; the toast reports "Banned X · skipped Y" (skipped = already banned, gone, or an admin). At most 200 per ban — the selection stops there.
3. **Stop new sign-ups from that network.** In the panel press **Block this network for new sign-ups…**: a reason, a length (1 day, 3 days, 1 week, 30 days, or 1–365 custom) and the end date. Existing accounts are not touched. The panel defaults to one day and requires acknowledging the impact on unrelated subscribers. Prefer account-level action when a carrier or venue shares one address.
4. **Review and lift.** **Users › Blocked networks** lists active blocks by reason, end date ("in 6 days" plus the exact time), how many accounts came from that network, and when it was made; **Lift…** ends a block at once.

The screens never show an IP address or a hash. The shared-network caution is shown wherever a ban or block starts. Code: `client/src/components/admin/SameNetworkPanel.tsx`, `BulkBanDialog.tsx`, `BlockNetworkDialog.tsx`, `BlockedNetworks.tsx`, `SharedNetworkCaution.tsx`; requests in `client/src/lib/abuseToolsApi.ts`; pure helpers (durations, the five-name preview, the 200 cap, relative times) in `client/src/lib/abuseTools.ts`, pinned by `tests/unit/abuseTools.test.ts`.

The endpoints, for scripting:

Each account records the **hashed** IP it signed up from (`users.signup_ip_hash`; no raw IP is stored). Admins never see or handle that hash: every tool takes a **user** and works on that user's network server-side.

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/admin/users/:id/same-network` | Other accounts that signed up from the same network as this user → `{ networkKnown, users: [{ id, username, createdAt, lastActive, isBanned }] }`. Add `?window=1h` to also get `createdNearby`: accounts created within one hour either side of this one, from any network. `networkKnown: false` for accounts created before 2026-12-16. |
| `POST` | `/api/admin/users/bulk-ban` | `{ userIds: uuid[] (1–200), reason }` → `{ banned, skipped }`. Each ban is permanent and goes through the same path as a single ban (`banUserWithHistory`, live socket closed, a `ban_user` audit row with `details.bulk = true`). Missing accounts, accounts already banned, and admin accounts are skipped. |
| `POST` | `/api/admin/ip-bans` | `{ userId, reason, days (1–365) }` → refuses **new sign-ups** from that user's sign-up network until it expires. Existing accounts on that network are not touched — ban them with bulk ban. `409` if the account's network is not known. Audit row `create_ip_ban`. |
| `GET` | `/api/admin/ip-bans` | Unexpired network bans, newest first: `{ id, reason, createdBy, expiresAt, createdAt, accountCount }` (accounts that signed up from that network). |
| `DELETE` | `/api/admin/ip-bans/:id` | Lift a network ban. Audit row `delete_ip_ban`. |

A refused sign-up gets the generic "We can't create an account right now" (`403`), so the visitor cannot tell their network is banned.

**Caveats.** A network is a shared thing: a café's Wi-Fi, a campus, a mobile carrier's shared address (CGNAT) can put many real people behind one IP. Prefer short bans (a day or two) and check `accountCount` and the same-network list before banning. Hashes only match while `IP_HASH_SECRET` is unchanged; rotating it makes every stored hash and ban useless.
