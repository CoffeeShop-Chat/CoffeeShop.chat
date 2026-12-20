# Fair play and contact safety

## Trivia rollout

Web, WebSocket and unverified runs are casual. A current mobile client on a server with an attestation verifier can request ranked play before the first question. Both players must qualify. Missing or failed verification still allows the game to finish casually. Older clients that only attach proof to answers play casually. DuelBot is practice. Category badges continue to measure human play in both modes.

1. Check the existing Play Integrity and App Attest configuration on staging. With neither configured, verify that no match changes ratings or pays Beans. Keep development attestation disabled in production.
2. Test two physical devices with official builds. Verify both mobile platforms, a mixed web/mobile game, a timeout and a resumed game. Check the final ratings and Bean ledger. Proof caching is process-local. Route a run to the same backend worker where possible. A restart or worker switch can make an iOS assertion unverifiable and the game casual.
3. The startup migration adds the nullable `duels.scoring_rules` column. New duels store the timer and point settings alongside their question set. Both players keep the same rules through restarts and retries. Earlier games finish as casual under the old defaults of 15 seconds, 100 base points, 100 speed points and no reading window. If the old deployment used custom values, let its open games finish before switching versions.
4. Compare completion, ties and repeat play before and after rollout. Compare answer times by question length and difficulty. Keep observation separate from enforcement.

Super admins can open **Moderation → Duel fair play → Check patterns**. The calculation reads existing human duel history on demand. It considers at most the last 10,000 completed games in 30 days. A player needs 5 games and 25 answers. Candidates score at least 50 points. This score is a heuristic, not a probability.

| Signal | Points |
| --- | ---: |
| At least 40% of all answers are correct in under one second on questions at least 60 characters long | 40 |
| Population standard deviation of answer times at most 120 ms | 35 |
| At least 95% correct across three or more categories | 15 |
| At least ten duels with one opponent only | 10 |

Review the underlying sample and check for repeated questions, accessibility tools, timeouts and network effects. No automatic reward holds, reversals or bans. Do not treat this as evidence that a particular person used AI. Attestation checks app integrity and cannot detect another device looking up answers.

## Contact safety

A clear underage disclosure triggers the existing review hold. Protect the speaker, withhold the submission, and stop incoming messages, voice-note initiation, friend requests and duel challenges while held. The chat notice is deliberately neutral. A manual report alone does not place anyone on hold. A participant can report an existing conversation while the other account is paused.

Review urgent cases individually. The multiple-conversation indicator requires open cases involving at least two other participants within 30 days. It combines eligible automatic grooming or exploitation cases and member reports of inappropriate contact with minors. Each requires server-captured text from the reported account. Duplicates from the same exchange, dismissed reports and age disclosures do not increase the count. See [moderator instructions](../07_business_process/01_moderation_workflow.md#22-admin-review). Check attribution, language, age context, protective replies and intent. Dismiss errors promptly. Only a moderator can issue a permanent ban. Follow the existing preservation and reporting process for confirmed abuse.

## Targeted age verification

Verification is off by default. Signup still uses the existing 18+ affirmation. A moderator can request verification on a pending age disclosure, an ambiguous age finding, or a member report explicitly marked **Suspected underage account**. The moderator must review the evidence first. Report counts, other safety cases and trivia activity never start checks. A request pauses that account, including incoming contact. The user can request manual review without uploading documents.

The user chooses whether to create a link. The server sends only a fresh UUID to [Veriff session creation](https://devdocs.veriff.com/apidocs/v1sessions). The URL is returned to that user without storing it. The user or moderator must refresh the [decision](https://devdocs.veriff.com/apidocs/v1sessionsiddecision-1) after completion. The server checks the signed response against the integration, session and challenge. A browser redirect has no authority. The local session lasts 30 minutes with at most two starts per case. Polling is limited to once per five seconds. A terminal result clears provider identifiers. The cleanup job clears expired session references every minute. Closing the report removes the check, leaving the moderator action log. A moderator must decide the case even after a successful result. Other holds and bans remain in force.

### Activation checklist

1. Keep `AGE_VERIFICATION_PROVIDER` empty during rollout. Apply the safety table migration before serving requests. Confirm the manual review queue, access controls, notices, support coverage and retention schedule. Obtain legal and privacy review for the locations served, including possible collection from children, biometric processing, transfers and deletion. Confirm the provider's own retention and link lifetime, which the local timeout cannot control.
2. Provision a dedicated Veriff Age Validation integration. Use synthetic sandbox identities first. Confirm that an approved decision means **at least 18** and excludes identity data. A generic identity approval cannot establish age. Verify the [API origin](https://devdocs.veriff.com/apidocs/veriff-public-api-guides), hosted session origin and response contract with Veriff. The adapter expects signed JSON responses with the same client key and echoed endUserId, and an approved status with code 9001. Stop rollout if the tenant uses a different contract, provides personal details or does not support this product locally.
3. Configure `VERIFF_AGE_API_ORIGIN` and `VERIFF_AGE_HOSTED_ORIGIN` as exact HTTPS origins without a trailing slash or path on veriff.com or veriff.me subdomains. Load `VERIFF_AGE_KEY` and `VERIFF_AGE_SECRET` from server secrets. Set `VERIFF_AGE_ONLY_18_CONFIRMED=true` only for the threshold-specific tenant. Set `AGE_VERIFICATION_PROVIDER=veriff` in the test environment. Do not log provider responses or link URLs in proxies, monitoring or analytics.
4. Test under-18, exactly-18, older, expired, unavailable and inconclusive fixtures. Verify both clients, returning users and concurrent submissions. Test an erroneous report and manual appeal. Use no real records until all checks pass and the approved notices are live. To disable, clear the provider selection and restart all instances. Resolve outstanding holds manually.

### Bangladesh pilot shortlist · 20 December 2026

Evaluate Veriff first using synthetic sandbox records. Its age-specific documentation explicitly describes withholding birth dates from the relying service. Keep Yoti as a second option. Neither provider has been contacted or enabled.

| Candidate | Evidence | What still needs verification |
| --- | --- | --- |
| [Veriff Age Validation](https://www.veriff.com/product/age-validation) | The provider describes a threshold verdict and [lists Bangladesh](https://www.veriff.com/supported-countries) for passports, ID cards and driving licences. | Check whether the specific age-only product supports those documents for this Bangladesh-based operator. Confirm whether any identity fields or images are visible in webhooks, support tools, exports or dashboards. |
| [Yoti Doc Scan](https://developers.yoti.com/age-verification/doc-scan) | Supports a configurable age threshold. Yoti’s [general document matrix](https://developers.yoti.com/identity-verification/supported-documents) lists Bangladeshi passports, national IDs and driving licences. | Require a threshold result without exact age. Verify which documents work in the hosted age flow and whether the vendor can disable unnecessary data collection and retention. |

The country lists describe documents. They do not establish product availability, contracting eligibility, price, processing location or retention. Require a written answer on each before using real data. Include accessibility, Bangla instructions and an alternative for eligible adults without a supported ID. Test people immediately below 18, exactly 18 and over 18 using vendor fixtures. Treat an expired, unavailable or inconclusive check separately from a confirmed age result. Never label someone a predator based on an age check.

### Questions for legal review

Bangladesh’s [2025 ordinance page](https://bdlaws.minlaw.gov.bd/act-print-1574.html) records its repeal. Use the [Personal Data Protection Act, 2026](https://bdlaws.minlaw.gov.bd/act-print-1692.html) and confirm commencement dates and implementing rules before publishing the draft notices.

- Document the legal basis, necessity and scope of each purpose separately, including private-message screening, cross-conversation flags and fair-play analysis. Review sections 5–9 and 15–16. Check how suspected minors’ data and reports of possible offences must be handled.
- Review retention, record keeping, breach notices and overseas processing against sections 18–20 and 29. Confirm whether existing backup and evidence deletion schedules need changes.
- Review any proposed reliance on section 24 with counsel. A goal of preventing abuse alone does not demonstrate that a particular processing operation qualifies for an exemption.
- Resolve provider responsibilities, onward transfers, retention of rejected attempts and the process for mistakes before changing the current self-declaration flow.
