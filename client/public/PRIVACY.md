# Privacy Policy — CoffeeShop.chat (Public Beta)

**Data Controller:** CoffeeShop.chat, an independent project run by an individual in Bangladesh
(not a company) ("**CoffeeShop**", "**the Operator**", "**we**").
**Contact:** privacy@coffeeshop.chat

**Last updated:** 2 January 2027, effective 7 January 2027. Versions: /legal/archive.

This policy explains what personal data the public beta of CoffeeShop.chat collects, why, and
your rights. We operate from Bangladesh, where the [Personal Data Protection Act, 2026](https://bdlaws.minlaw.gov.bd/act-print-1692.html)
governs personal data. The beta is open to anyone aged 18 or over,
wherever they are; Section 7 explains the rights of users outside Bangladesh.

## In short

- You don't need your real name, phone number or email. An email is optional.
- Your exact position is never stored. Other people see a broad distance range, and your city if
  you set one.
- We don't sell data or show ads. The website uses Google Analytics **only if you allow it**; the
  mobile app never does.
- Chats are stored on our server until deleted, and they are **not end-to-end encrypted**. Text
  is checked automatically for safety, and a person may read parts of it in the cases listed in
  Section 2.
- You can ask for a copy of your data, correct it or delete your account at any time (Section 7).

## 1. Data we collect

You give us most of this yourself when you join, fill in your profile or use a feature. The rest
is recorded automatically by our server, or comes from other people, for example in a report or
a rating.

| Category | Details | Why |
|---|---|---|
| Joining data | How you joined (open registration, invitation code, or presence at a venue) and, if you used one, your invitation code. A venue location check is used once at sign-up and never stored | Operate the joining rules in force when you signed up |
| Sign-up network identifier | A keyed, one-way hash of the IP address you signed up from, kept with your account (the address itself is not stored) | Detect spam accounts and enforce bans |
| Sign-up checks | Existing sessions, a keyed hash of the random sign-up cookie, and possible links to active bans | Detect possible ban evasion for moderator review |
| Check that you are a person | When you press the last button of sign-up, your browser or app may contact **Cloudflare Turnstile**, which looks at technical signals (such as your IP address, browser type and how the connection is made) and tells us only whether the check passed. It is not used at any other time, and we do not store its result | Keep out automated sign-ups |
| Invitation requests | If you ask for an invitation: your email address, your note, and our decision | Decide on the request and send you a code |
| Profile | Username, interests, optional age range, optional gender, optional bio, avatar. Other people can see these | Operate your account and matching |
| City and country | The city or country you set. Other people can see them | Show you local people and posts |
| Approximate location | If you grant permission: coordinates **rounded to ~111 m (0.001°)** before storage — never your exact position. Other users see only a **broad range** (such as "under 10 km"), never the distance. Each post also keeps the rounded position or city you had when you wrote it, until the post is deleted | Find nearby users and show posts in the right area |
| Who can find you | Your profile appears in the people list for others in your area. When few people are near someone, it can also appear to people **further away, anywhere**, for up to **24 hours** after you last used the app. They are not told when that was. Ghost Mode removes you from the list | Help people find someone to talk to |
| Online status | When you last used the app. Other people can see it unless you turn off **online status** in the mobile app’s Settings, or ask us to | Show who is around |
| People you connect with | Friends and friend requests, favourites, and people you block | Run these features and respect your blocks |
| Ratings of people | Ratings you give and receive after a chat, with a keyed hash of the IP address they were sent from. Other people see only the average and the number of ratings | Help people choose who to talk to, and detect abuse |
| Content | Posts, comments, likes, chat messages (text and optional in-chat voice messages), stored until deleted or reset | Deliver the Service |
| P2P voice notes | Audio streams device-to-device (WebRTC) and is **never stored on our servers**. If a direct connection fails, the **encrypted stream may pass through our relay server without being stored or decrypted**. We keep only connection-setup signals and an outcome marker | Deliver the feature |
| Ban appeals | Your appeal statement, a reference to the ban, submission time and review outcome | Let staff review the decision and show your appeal status |
| Safety & moderation data | Reports you make or that are made about you (including copies of reported posts or recent chat messages), automatic safety flags and sampled chat excerpts for human review, enforcement records, and data preserved for investigations | Safety and legal compliance |
| Trivia duels | Player and opponent IDs, questions, answers, server timings, scores, ratings and app verification status | Run duels, award Beans and review unusual play |
| Beans | Bean balance and activity ledger (test currency — **Beans are never sold for real money**, so no payment data is collected) | Test the in-app economy |
| Support | Bug reports and feature requests you send in the app, and emails you write to us | Answer you and fix problems |
| Optional email | Only if you link an email for login, stored with a securely hashed password | Login and recovery. If you have confirmed the address, we also email you when a moderator removes one of your posts |
| Technical | If you turn on notifications: a push token and your device's system and version; **pseudonymised IP** — IPs are SHA-256 hashed before logging; raw IPs are not retained except transiently to serve requests | Security and delivery |
| Diagnostics (beta) | Error logs kept on our own servers, which may incidentally include fragments of content involved in a bug | Fix the bugs you find |
| Analytics (website only, **only if you allow it**) | **Google Analytics 4** (Google LLC): which public pages you open, which features you use (for example that you sent a message or post and how long it was, never its words), whether you set a location, your **country**, and technical details of your browser. Google sees your IP address when your browser connects, and gives your browser a random identifier in a cookie. Analytics does not run on login, email-verification or password-reset links. We do not use it for advertising | Understand usage and improve the Service |

We do **not** sell personal data and show **no advertising**. Apart from the analytics provider
named above and in Section 3, we use no trackers. The website asks before it uses Google Analytics. Until you choose **Allow**, nothing is loaded from
Google Analytics and it sets no cookies. You can change your answer at any time with the switch at
the top of this page on the website, or in **Profile → Settings**. Turning it off stops it at once
and removes its cookies from your browser. The Service works the same either way.

**Information that needs extra care.** Some of this could harm someone if it were exposed or
misused: your location, your private messages, your age range and gender, and records of
reports, bans or accusations. We limit who can open it, round or hash it where we can, and never
use it for advertising. Please don't put health details, religion, politics, sexual orientation or
ID numbers in your profile, posts or chats. We never ask for them.

### Cookies and browser storage

| Name | What it is for | How long |
|---|---|---|
| `sessionToken` | Keeps you signed in | 30 days |
| `signupBudget` | Limits repeated sign-ups from one browser | 1 hour |
| `_ga`, `_ga_…` | Google Analytics (website only, only if you allow it) | Up to 2 years, or until you turn it off |
| Storage in your browser | A copy of your own profile | Until you sign out |
| Storage in your browser | Your theme and sound settings, your answer about Google Analytics, and a note of a chat to open | Until you clear your browser data |

The mobile app keeps your sign-in and settings on your phone.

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
legal obligations. We ask for your permission before using your location, sending notifications or
using Google Analytics.
Section 7 explains how to withdraw it. Safety and security checks are described below.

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

**Limits against spam.** We limit how many new conversations an account can start in a day, and how
many people who have not replied can be sent the same message, link or contact detail. To
recognise a repeat we keep a keyed, one-way hash of parts of the message for a day, not the words.
When someone reaches the repeat limit, further copies are not delivered, and a moderator may see
the text. To dispute a mistake, contact **appeals@coffeeshop.chat**.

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
or at the end of the beta (Terms, Section 2).

## 3. Sharing and processors

Personal data is shared only with providers processing it on the Operator's behalf, and with
authorities where Section 5 applies:

- **Hosting:** Contabo GmbH, Germany — application servers and database, located in the
  European Union
- **Microsoft (OneDrive)** — off-site copies of the rotating database backups
- **Resend** — sends our emails (only if you link an email or ask for an invitation)
- **Zoho** — hosts the mailboxes you write to, such as privacy@coffeeshop.chat
- **Cloudflare (Turnstile)** — checks, at sign-up only, that a person and not a program is signing up.
  Cloudflare also uses the signals to improve its bot detection, under its own
  [Turnstile privacy terms](https://www.cloudflare.com/turnstile-privacy-policy/)
- **Google Play Integrity and Apple App Attest** — mobile app verification for ranked duels
- **Firebase Cloud Messaging (Google)** — push notification delivery (token only)
- **Google Analytics (Google LLC)** — website usage analytics, only if you allow it, as described in
  Section 1
- **DiceBear** — draws avatar pictures. Our server sends it the text the picture is drawn from:
  an account ID with the age range and gender you chose, if any, or a username for a preview.
  It does not receive your IP address, except from older versions of our mobile app, which contact
  it directly

No payment processors are engaged: the Service takes no payments. No data is shared with
advertisers or data brokers.

**Third-party clients.** If you choose to use the Service through software that is not one of
our official apps (Terms, Section 8), that software can see your login session and the data
you access through it. Its developer is not our processor, and this policy does not cover what
it does with your data.

## 4. International transfer

Beta data is hosted in the **European Union** and accessed from **Bangladesh** to operate the
Service. Backup copies are held by **Microsoft**, which may store them on servers outside both
Bangladesh and the European Union.
The other providers named in Section 3 also process their part of the data on servers outside
Bangladesh, including in the **United States and the European Union**. We send data abroad
because the Service you asked for runs there, or with your consent. Mobile app verification may
also involve processing by Google or Apple outside Bangladesh. We must follow applicable transfer and local storage
requirements under Bangladesh’s Personal Data Protection Act, 2026.

## 5. Disclosure to authorities

We disclose information when required by law or valid legal process, and where we reasonably
believe disclosure is necessary to prevent or investigate harm to any person — in particular
the exploitation or abuse of a minor. Apparent child sexual abuse material is reported to the
appropriate authorities, including Bangladesh law enforcement and, where applicable, NCMEC.
Data relevant to a safety investigation or legal process may be preserved beyond normal
deletion timelines (Terms, Section 5).

## 6. Retention

| Data | Retention |
|---|---|
| Sessions / security tokens | Random signup cookie and its keyed hash for 1 hour (signup only), login sessions 30 days; magic links 15 min; CSRF tokens 1 h |
| Content and profile | Until you delete it, you delete your account, or a beta reset occurs |
| In-app ban appeals | We remove the statement when staff decide the appeal. If the ban expires, changes or is lifted separately, the next hourly cleanup removes the pending statement. The submission and decision record stays with the ban until the ban record or account is deleted. |
| Possible ban evasion | The link to the original ban is removed when the review closes or the underlying ban record is deleted. The moderation record follows the safety data policy below. |
| Sign-up network identifier | Kept with your account; deleted when the account is deleted |
| Invitation requests | Deleted automatically 90 days after we approve or refuse the request. A request we have not decided on stays until we do. Deleting an account with the same email deletes the request sooner. Without an account, write to **privacy@coffeeshop.chat** and we will delete it |
| Friends, favourites, blocks, ratings, support requests, push tokens | Until you remove them, where the app lets you, or delete your account. When you remove a friend or decline a request, we keep a record of it so that the other person cannot send you a friend request. We delete it when you become friends or when either account is deleted |
| Emails you send us | Until your request is settled and we no longer need the record of it |
| Deleted content / accounts | Removed from active systems immediately; purged from rotating backups within **30 days** |
| Trivia history and verification status | Until account deletion or a beta reset. Fair-play analysis uses the most recent 10,000 completed human duels within 30 days. |
| Direct message settings | Until you change the setting or delete your account. We remove expired prompt preferences during hourly cleanup. |
| Private message pilot | Processing records include a message reference for up to 24 hours. We keep the prediction, report reference and review details while the case is open and for 30 days after closure. The separate evidence policy applies to excerpts. |
| Local AI comparisons | We keep a report reference, assessments, selected language and processing details for 30 days. Deleting the report removes the comparison sooner. We make no extra copy of the evidence for these records. |
| Contact comparisons | We calculate age-question counts on demand without storing them. Links between a temporary restriction and its supporting reports last until the report or restriction record is deleted. |
| Report evidence | While a report is open and for 90 days after review or dismissal. If the report itself is deleted, the 90 days run from capture. Deleting the original post or message does not erase the evidence copy. |
| Other safety/moderation and preserved data | Duration of the investigation or legal process, then deleted |
| Error logs and pseudonymised security logs | Limited by size, not by date: the oldest entries are overwritten as new ones arrive |
| Spam-limit counters and message hashes | Expire after 24 hours, then deleted |
| Google Analytics | Google deletes records of single events after 2 months, and records tied to the identifier in your browser 14 months after your last visit. Totals that do not identify anyone can be kept longer |
| End of beta | Unless migrated to the launched service with notice to you, beta personal data is deleted |

## 7. Your rights

At any time, free of charge, you can:

- **See your data and get a copy.** On the website: **Profile → Settings → Export my data**. In
  the app: **Settings → Export my data** (if you do not see it, update the app). The file holds
  your profile and settings, interests, posts, comments, likes, messages, friends and friend
  requests, the people you ignore or marked as favourites, the ratings you gave, your duels and
  Bean ledger, the reports and support requests you sent, the devices registered for
  notifications (not the push token itself) and any invitation request. It does not hold what
  other people did, such as ratings or reports about you. For that, for anything else we hold,
  who we shared it with, or how an automatic check affected you, write to us.
- **Correct it** in your profile, or write to us. If we refuse a correction, we will tell you why.
- **Delete your account and data** in **Settings** on the website or in the app. We remove it from
  active systems immediately and from backups within **30 days**, apart from the safety records
  in Section 6.
- **Withdraw your consent.** For location, turn off the permission in your device settings; to
  remove a location we already saved, change your location to **Anywhere**. Posts you already wrote
  keep theirs until you delete them. For notifications, turn
  them off in the app or your device. For Google Analytics, use the switch on this page or in
  **Profile → Settings** on the website. You can clear optional profile details at any time. This does
  not affect what we did before you withdrew.
- **Object** to a use of your data that could harm you, including an automatic one.

Write to **privacy@coffeeshop.chat**. We may ask for something that shows the account is yours.
Please do not send identity documents. If you have lost access to an anonymous account, we may not be
able to tell which one was yours. We answer within the period required by law or 30 days,
whichever is shorter.

**Complaints.** These rights come from Bangladesh’s Personal Data Protection Act, 2026. If you
think we have not respected them, tell us first if you can. You may also complain to the National
Data Management Authority (জাতীয় উপাত্ত ব্যবস্থাপনা কর্তৃপক্ষ). The Act’s complaint
procedure begins on a date the government will announce.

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
