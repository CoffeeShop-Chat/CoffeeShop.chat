# Privacy Policy — CoffeeShop.chat (Closed Beta)

**Data Controller:** Coffeeshop Limited, a company registered in Bangladesh, operating
the CoffeeShop.chat service ("**the Operator**").
**Contact:** privacy@coffeeshop.chat

**Last updated:** 1 December 2026, effective 15 December 2026. Versions: /legal/archive.

This policy explains what personal data the closed beta of CoffeeShop.chat collects, why, and
your rights. It is written to comply with the **Personal Data Protection Ordinance, 2025 of
Bangladesh (PDPO)**. The beta is offered only to invited users located in Bangladesh, aged 18
or over.

## 1. Data we collect

| Category | Details | Why |
|---|---|---|
| Invitation data | Your invitation code and the fact that the Operator invited you (directly, or by approving your invitation request) | Operate the closed beta and the 18+ access control |
| Profile | Username, optional age range, optional gender, optional bio, avatar | Operate your account and matching |
| Approximate location | If you grant permission: coordinates **rounded to ~111 m (0.001°)** before storage — never your exact position. Distance shown to other users is snapped to a **~1.1 km grid** | Find nearby users |
| Content | Posts, comments, chat messages (text and optional in-chat voice messages), stored until deleted or reset | Deliver the Service |
| P2P voice notes | Audio streams device-to-device (WebRTC) and is **never stored on our servers**. If a direct connection fails, the **encrypted stream may pass through our relay server without being stored or decrypted**. We keep only connection-setup signals and an outcome marker | Deliver the feature |
| Safety & moderation data | Reports you make or that are made about you, enforcement records, and data preserved for investigations | Safety and legal compliance |
| Beans | Bean balance and activity ledger (test currency — **Beans are never sold for real money**, so no payment data is collected) | Test the in-app economy |
| Optional email | Only if you link an email for login, stored with a securely hashed password | Login and recovery |
| Technical | Push tokens (if enabled); **pseudonymised IP** — IPs are SHA-256 hashed before logging; raw IPs are not retained except transiently to serve requests | Security and delivery |
| Diagnostics (beta) | Error logs and crash diagnostics (processed via **Sentry**, Functional Software, Inc.), which may incidentally include fragments of content involved in a bug | Fix the bugs you find |
| Analytics | **Google Analytics 4** (Google LLC), for aggregate, anonymised usage measurement (e.g. which features are used, approximate region). Google sets cookies/identifiers in your browser; we configure it not to send precise location and we do not use it for advertising | Understand usage and improve the Service |

We do **not** sell personal data and show **no advertising**. Aside from the aggregate analytics
and diagnostics providers named above and in Section 3, we do not use cross-site advertising
trackers. You can opt out of Google Analytics with the
[Google Analytics Opt-out Browser Add-on](https://tools.google.com/dlpage/gaoptout) or your
browser's cookie controls.

## 2. How we use data — and an honest note about beta access

We use your data to operate the Service (accounts, matching, message delivery, notifications),
to handle reports and keep users safe, to secure the platform, and to debug and improve a
pre-release product. Legal bases under the PDPO: performance of the service you've requested,
your consent (location permission — withdrawable any time in device settings), the Operator's
legitimate purposes (safety, security, testing), and legal compliance.

**Beta transparency:** automated safety scanning has not yet been deployed. During the beta,
the Operator may directly access stored content — including message content — where reasonably
necessary to investigate a report, diagnose a bug you've raised, or verify that a feature works.
The Operator does not browse conversations out of curiosity, but you should assume that
**nothing you write in the beta is technically beyond the Operator's reach**, and treat the
beta accordingly. Automated scanning with human review limited to flagged/reported content is
the model committed for public launch.

**Data resets:** beta data, including content and Bean balances, may be wiped or reset during
or at the end of the beta (Terms, Section 1.4).

## 3. Sharing and processors

Personal data is shared only with providers processing it on the Operator's behalf, and with
authorities where Section 5 applies:

- **Hosting:** Contabo GmbH, Germany — application servers and database, located in the
  European Union
- **Microsoft (OneDrive)** — off-site copies of the rotating database backups
- **Resend** — transactional email (only if you link an email)
- **Firebase Cloud Messaging (Google)** — push notification delivery (token only)
- **Sentry (Functional Software, Inc.)** — error and crash diagnostics
- **Google Analytics (Google LLC)** — aggregate, anonymised usage analytics

No payment processors are engaged: the Service takes no payments. No data is shared with
advertisers or data brokers.

**Third-party clients.** If you choose to use the Service through software that is not one of
our official apps (Terms, Section 3.6), that software can see your login session and the data
you access through it. Its developer is not our processor, and this policy does not cover what
it does with your data.

## 4. International transfer

Beta data is hosted in the **European Union** and accessed from **Bangladesh** to operate the
Service. Backup copies are held by **Microsoft**, which may store them on servers outside both
Bangladesh and the European Union.
Limited technical data is also processed by our diagnostics and analytics providers (**Sentry**
and **Google Analytics**), which may process it on servers outside Bangladesh, including in the
**United States and the European Union**, under their respective safeguards. Cross-border storage
and transfer are conducted in accordance with the PDPO's cross-border transfer provisions; if
implementing rules classify any category we process as restricted, an in-country copy will be
maintained as required.

## 5. Disclosure to authorities

We disclose information when required by law or valid legal process, and where we reasonably
believe disclosure is necessary to prevent or investigate harm to any person — in particular
the exploitation or abuse of a minor. Apparent child sexual abuse material is reported to the
appropriate authorities, including Bangladesh law enforcement and, where applicable, NCMEC.
Data relevant to a safety investigation or legal process may be preserved beyond normal
deletion timelines (Terms, Section 5.4).

## 6. Retention

| Data | Retention |
|---|---|
| Sessions / security tokens | Login sessions ~2 h; magic links 15 min; CSRF tokens 1 h |
| Content and profile | Until you delete it, you delete your account, or a beta reset occurs |
| Deleted content / accounts | Removed from active systems immediately; purged from rotating backups within **30 days** |
| Safety/moderation and preserved data | Duration of the investigation or legal process, then deleted |
| Diagnostics / error logs | 30 days |
| Pseudonymised security logs | 90 days |
| End of beta | Unless migrated to the launched service with notice to you, beta personal data is deleted |

## 7. Your rights

At any time, free of charge:

- **Export** your data as JSON: **Settings → Export my data**
- **Delete** your account and data permanently: **Settings → Delete my account** (immediate
  removal from active systems; backup purge within **30 days**; safety-preservation exception)
- **Correct** your profile in the app
- **Withdraw location consent** in your device settings
- Contact **privacy@coffeeshop.chat** for anything else

You additionally have the rights granted by the PDPO, including access, rectification, erasure,
and the right to lodge a complaint with the data protection authority established under
Bangladesh's data governance framework. We respond to requests within the period required by
law or 30 days, whichever is shorter.

## 8. Security and breach notification

Data minimisation and pseudonymisation by design (location rounding before storage, IP hashing),
encryption in transit, access controls, and rate limiting. In the
event of a personal data breach we will notify the competent authority within the period
prescribed under the PDPO and inform affected users where the breach is likely to result in a
high risk to them. Beta caveat: pre-release software carries elevated defect risk — another
reason not to share sensitive information in chats.

## 9. Children

The Service is for adults (18+) only. Beta invitations are issued at the Operator's sole
discretion to applicants who attest to being 18 years or older, and access must not be passed to
anyone else. If we
determine an account is used by a person under 18, we terminate it and delete its personal data,
subject to safety-preservation and reporting obligations. Report suspected underage access:
**safety@coffeeshop.chat** (24-hour review).

## 10. Changes

We may update this policy during the beta. Material changes will be notified in the app or by
email before taking effect, and every version is archived at /legal/archive. A revised policy
covering age verification and international users will be published before public launch.
