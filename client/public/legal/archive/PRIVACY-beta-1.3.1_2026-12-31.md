# Privacy Policy — CoffeeShop.chat (Public Beta)

**Data Controller:** the individual who runs CoffeeShop.chat, an independent project (not a
company) ("**the Operator**").
**Contact:** privacy@coffeeshop.chat

**Last updated:** 31 December 2026, effective the same day. Versions: /legal/archive.

This policy explains what personal data the public beta of CoffeeShop.chat collects, why, and
your rights. We operate from Bangladesh, where the [Personal Data Protection Act, 2026](https://bdlaws.minlaw.gov.bd/act-print-1692.html)
governs personal data. The beta is open to anyone aged 18 or over,
wherever they are; Section 7 explains the rights of users outside Bangladesh.

## 1. Data we collect

| Category | Details | Why |
|---|---|---|
| Joining data | How you joined (open registration, invitation code, or presence at a venue) and, if you used one, your invitation code. A venue location check is used once at sign-up and never stored | Operate the joining rules in force when you signed up |
| Sign-up network identifier | A keyed, one-way hash of the IP address you signed up from, kept with your account (the address itself is not stored) | Detect spam accounts and enforce bans |
| Sign-up checks | Existing sessions, a keyed hash of the random sign-up cookie, and possible links to active bans | Detect possible ban evasion for moderator review |
| Profile | Username, optional age range, optional gender, optional bio, avatar | Operate your account and matching |
| Approximate location | If you grant permission: coordinates **rounded to ~111 m (0.001°)** before storage — never your exact position. Other users see only a **broad range** (such as "under 10 km"), never the distance | Find nearby users |
| Who can find you | Your profile appears in the people list for others in your area. When few people are near someone, it can also appear to people **further away, anywhere**, for up to **24 hours** after you last used the app. They are not told when that was. Ghost Mode removes you from the list | Help people find someone to talk to |
| Content | Posts, comments, chat messages (text and optional in-chat voice messages), stored until deleted or reset | Deliver the Service |
| P2P voice notes | Audio streams device-to-device (WebRTC) and is **never stored on our servers**. If a direct connection fails, the **encrypted stream may pass through our relay server without being stored or decrypted**. We keep only connection-setup signals and an outcome marker | Deliver the feature |
| Ban appeals | Your appeal statement, a reference to the ban, submission time and review outcome | Let staff review the decision and show your appeal status |
| Safety & moderation data | Reports you make or that are made about you (including copies of reported posts or recent chat messages), automatic safety flags and sampled chat excerpts for human review, enforcement records, and data preserved for investigations | Safety and legal compliance |
| Trivia duels | Player and opponent IDs, questions, answers, server timings, scores, ratings and app verification status | Run duels, award Beans and review unusual play |
| Beans | Bean balance and activity ledger (test currency — **Beans are never sold for real money**, so no payment data is collected) | Test the in-app economy |
| Optional email | Only if you link an email for login, stored with a securely hashed password | Login and recovery |
| Technical | Push tokens (if enabled); **pseudonymised IP** — IPs are SHA-256 hashed before logging; raw IPs are not retained except transiently to serve requests | Security and delivery |
| Diagnostics (beta) | Error logs kept on our own servers, which may incidentally include fragments of content involved in a bug | Fix the bugs you find |
| Analytics | **Google Analytics 4** (Google LLC), for aggregate, anonymised usage measurement (e.g. which features are used, approximate region). Google sets cookies/identifiers in your browser; we configure it not to send precise location and we do not use it for advertising | Understand usage and improve the Service |

We do **not** sell personal data and show **no advertising**. Aside from the aggregate analytics
provider named above and in Section 3, we do not use cross-site advertising
trackers. You can opt out of Google Analytics with the
[Google Analytics Opt-out Browser Add-on](https://tools.google.com/dlpage/gaoptout) or your
browser's cookie controls.

## 2. How we use data — and an honest note about beta access

At signup, we look for possible attempts to evade active bans. We flag reuse of a
short-lived signup cookie or a matching long bio on the same signup network as a recently
banned account. Neither match alone limits access. A valid session from a banned account
can also trigger a temporary limit on new contact and public posting for up to one hour.
A moderator reviews the match. Shared networks alone do not trigger these checks. You
can request review at **appeals@coffeeshop.chat**.

We use your data to operate the Service (accounts, matching, message delivery, notifications),
to handle reports and keep users safe, to secure the platform, and to debug and improve a
pre-release product. We process data needed to provide the service you request and to meet
legal obligations. We request your permission for location use. You can withdraw it at any
time in device settings. Safety and security checks are described below.

**Fair play.** For ranked attempts we verify the mobile app using Google Play Integrity or
Apple App Attest. We cache a digest of the verification proof for reuse for up to four minutes.
Senior administrators can compare timing, accuracy, categories and opponent patterns in recent
completed human duels. We calculate these indicators on demand. They do not automatically
change a rating, withhold a reward or ban anyone.

**Automated safety scanning:** text you post, comment, put in your bio, or send in private
messages is checked automatically, on our own servers, for signs of child exploitation, sexual
solicitation, threats, harassment, scams, spam and attempts to move people off the Service.
Some matches create a flag with a copy of the text for the Operator to review. For age and
child-safety checks, we may also review up to four recent messages from that conversation.
A clear statement that you are under 18 can pause access until a moderator reviews it.
Certain signs of exploitation or grooming can pause access for up to 24 hours. We withhold
the submission that triggered the pause and keep the evidence with reports (Section 6).
During a hold, we pause incoming contact.

**Patterns across conversations.** We prioritize open child-safety concerns involving
the same account and different participants within 30 days. Moderators can compare
reported or flagged exchanges. When they request a comparison, our server checks up to
500 recent outgoing text messages from that period for direct age questions. Moderators
see how many distinct accounts outside the friends list received those questions. The
count does not reveal other chat text or recipient names. We log reviews and decisions.
Age questions and report counts alone do not trigger a restriction. To dispute a mistake,
contact **safety@coffeeshop.chat**.

We may use local AI to summarize excerpts from evidence already collected for a report.
When we evaluate the AI, we turn off these summaries. After a moderator assesses and closes
a report, we may ask the AI to classify excerpts and compare its answer with the moderator’s
assessment. The excerpts can include both sides of a conversation. We leave out account IDs,
but the words themselves could identify someone. Senior moderators can see combined results.

We may also run a limited pilot that checks a random sample of new private text messages
after they are saved. The local AI may read the new message and up to four earlier texts
between the same two people from the previous 30 minutes. We limit each excerpt to 600
characters. It can
flag a conversation for review or give it higher priority. To check for missed problems,
moderators may also review a small random sample of messages the AI did not flag.
We keep the selected excerpts as report evidence. We use reviewers’ classifications and
the AI’s predictions to measure mistakes and improve our safety checks. The pilot does
not train a model on private messages.

AI cannot hide your messages or restrict your account. No chat content goes to an external AI service.

**Private chat choices** — You can limit direct messages to replies from people you’ve
messaged. A phrase directed at you may bring up a private question about blocking or
reporting. Choosing “No” quiets similar language prompts in that chat for seven days.
We store the two account IDs and timestamps for this preference. A new threat or another insult
after you ask the sender to stop can prompt you again. Other safety checks continue.
The sender cannot see your answer.

**Beta transparency:** during the beta, the Operator may directly access stored content —
including message content — where reasonably necessary to investigate a report or flag,
diagnose a bug you've raised, or verify that a feature works. The Operator does not browse
conversations out of curiosity, but you should assume that **nothing you write in the beta is
technically beyond the Operator's reach**, and treat the beta accordingly.

**Data resets:** beta data, including content and Bean balances, may be wiped or reset during
or at the end of the beta (Terms, Section 1.4).

## 3. Sharing and processors

Personal data is shared only with providers processing it on the Operator's behalf, and with
authorities where Section 5 applies:

- **Hosting:** Contabo GmbH, Germany — application servers and database, located in the
  European Union
- **Microsoft (OneDrive)** — off-site copies of the rotating database backups
- **Resend** — transactional email (only if you link an email)
- **Google Play Integrity and Apple App Attest** — mobile app verification for ranked duels
- **Firebase Cloud Messaging (Google)** — push notification delivery (token only)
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
Limited technical data is also processed by our analytics provider (**Google Analytics**), which
may process it on servers outside Bangladesh, including in the **United States and the European
Union**, under its safeguards. Mobile app verification may also involve processing by Google
or Apple outside Bangladesh. We must follow applicable transfer and local storage requirements
under Bangladesh’s Personal Data Protection Act, 2026.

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
| Sessions / security tokens | Random signup cookie and its keyed hash for 1 hour (signup only), login sessions 30 days; magic links 15 min; CSRF tokens 1 h |
| Content and profile | Until you delete it, you delete your account, or a beta reset occurs |
| In-app ban appeals | We remove the statement when staff decide the appeal. If the ban expires, changes or is lifted separately, the next hourly cleanup removes the pending statement. The submission and decision record stays with the ban until the ban record or account is deleted. |
| Possible ban evasion | The link to the original ban is removed when the review closes or the underlying ban record is deleted. The moderation record follows the safety data policy below. |
| Sign-up network identifier | Kept with your account; deleted when the account is deleted |
| Deleted content / accounts | Removed from active systems immediately; purged from rotating backups within **30 days** |
| Trivia history and verification status | Until account deletion or a beta reset. Fair-play analysis uses the most recent 10,000 completed human duels within 30 days. |
| Direct message settings | Until you change the setting or delete your account. We remove expired prompt preferences during hourly cleanup. |
| Private message pilot | Processing records include a message reference for up to 24 hours. We keep the prediction, report reference and review details while the case is open and for 30 days after closure. The separate evidence policy applies to excerpts. |
| Local AI comparisons | We keep a report reference, assessments, selected language and processing details for 30 days. Deleting the report removes the comparison sooner. We make no extra copy of the evidence for these records. |
| Contact comparisons | We calculate age-question counts on demand without storing them. Links between a temporary restriction and its supporting reports last until the report or restriction record is deleted. |
| Report evidence | While a report is open and for 90 days after review or dismissal. If the report itself is deleted, the 90 days run from capture. Deleting the original post or message does not erase the evidence copy. |
| Other safety/moderation and preserved data | Duration of the investigation or legal process, then deleted |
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

You additionally have the rights granted by the Act, including access, rectification, erasure,
and the right to lodge a complaint with the data protection authority established under
Bangladesh's data governance framework. We respond to requests within the period required by
law or 30 days, whichever is shorter.

**If you live outside Bangladesh,** the rights above are available to you too. If the law where
you live gives you further rights over your data (for example the EU or UK GDPR), contact
**privacy@coffeeshop.chat** and we will respond under that law where it applies to us. You may
also complain to the data protection authority where you live.

## 8. Security and breach notification

Data minimisation and pseudonymisation by design (location rounding before storage, IP hashing),
encryption in transit, access controls, and rate limiting. In the
event of a personal data breach we will notify the competent authority within the period
prescribed under the Act and inform affected users where the breach is likely to result in a
high risk to them. Beta caveat: pre-release software carries elevated defect risk — another
reason not to share sensitive information in chats.

## 9. Children

The Service is for adults (18+) only. Every account holder must confirm they are 18 or older
when creating an account, and accounts must not be passed to anyone else. Automated scanning
(Section 2) also looks for signs that a user may be under 18. If we
determine an account is used by a person under 18, we terminate it and delete its personal data,
subject to safety-preservation and reporting obligations. Report suspected underage access:
**safety@coffeeshop.chat** (24-hour review).

**Age review.** If there are credible signs of underage access, a moderator reviews
the relevant reports and available evidence. We do not use a third-party age verification
service or request identity documents for this review. To appeal a mistake, contact
**safety@coffeeshop.chat** without attaching any ID.

## 10. Changes

We may update this policy during the beta. Material changes will be notified in the app or by
email before taking effect, and every version is archived at /legal/archive.
