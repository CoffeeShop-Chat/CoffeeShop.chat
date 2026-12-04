# Terms of Service

The Terms of Service are **not** kept in this file. The only authoritative text is the one the
apps display:

| Document | Live file | Served at |
|---|---|---|
| Terms of Service | `client/public/TOS.md` | `/TOS.md` (web `/terms`, mobile Terms screen) |
| Privacy Policy | `client/public/PRIVACY.md` | `/PRIVACY.md` |
| Child Safety Policy | `client/public/CHILD-SAFETY.md` | `/CHILD-SAFETY.md` |

An older copy of the Terms used to live here and drifted out of date; it was removed on
2026-12-01 so that the repository holds one version only. Do not reintroduce a duplicate.

## Changing a legal document

1. Copy the current live file to `client/public/legal/archive/` as
   `<DOC>-<version>_<effective-date>.md` and add a line to `client/public/legal/archive/index.md`.
2. Edit the live file. Bump its version (Terms) or "Last updated" date (Privacy, Child Safety).
3. Set the effective date in the future. Both the Terms (Section 9.1) and the Privacy Policy
   (Section 10) promise that material changes are notified in the app or by email **before**
   they take effect, and the apps have no automatic change notice — the notice is a manual step.
4. Check every factual statement against the code and the running production system (hosting
   provider, backup destination, processors, what is and is not collected). See
   `docs/08_security/04_privacy_and_gdpr.md`.
5. Update the `Version:` spot-check string in `mobile/README.md`.
