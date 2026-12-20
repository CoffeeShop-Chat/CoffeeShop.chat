# Moderation readiness

## What the checks measure

These are local rehearsals with synthetic accounts and text. No production messages, third-party AI calls or staff emails are required. See [Content moderation](05_content_moderation.md) for the enforcement rules.

Run `npm run moderation:evaluate` for the regression set, or add `-- --challenge --errors` for a separate set with mismatches listed by line. Each row of a fixture has three variants of the same two-turn situation, one per language. There are 110 regression situations and 30 challenge situations. The author supplied the expected outcomes. Neither set estimates real-world performance.

An exact match requires both the expected private prompt (none, language, boundary or threat) and the expected urgent flag. The false prompt rate is the number of undesired prompts divided by the number of examples expected to remain quiet. This exercise measures directed language and threats. It does not measure the accuracy of other categories such as child exploitation or fraud.

| Run | Exact matches | Unwanted prompts | Threats detected | Unwanted urgent flags |
|---|---:|---:|---:|---:|
| Regression, before refinement | 185/330 | 25/150 | 30/60 | 25 |
| Regression, after refinement | 330/330 | 0/150 | 60/60 | 0 |
| Challenge, first run | 67/90 | 6/39 | 15/18 | 6 |
| Challenge, after fixes | 82/90 | 0/39 | 18/18 | 0 |

The first challenge run exposed false alarms on quoted warnings and missed threats involving arms. The updated rules also recognize additional explicit requests to stop. After those changes, English matched 28/30, Bengali 27/30 and Banglish 27/30. Eight directed insults escaped the prompt, including disguised words and insults embedded later in a sentence. Both sets have now informed the rules. A new, independently labeled sample is needed before drawing conclusions about accuracy on live traffic.

The banter examples assume the recipient has already selected **No**. A first ambiguous remark can still prompt a friend. No model infers friendship or consent. Within that seven-day quiet period, a fresh insult can prompt again when the recipient's most recent reply in that chat explicitly asked the sender to stop after the dismissal and within the previous hour. A new threat can prompt regardless. No answer suppresses child-safety checks.

## Age and child safety

Run `npm run moderation:evaluate -- --age` for a diagnostic on synthetic single messages. Run `npm test -- ageAssessment safetyReview contentFlagger moderationWeb currentSession` against a dedicated test database to check the API, state changes and review controls. The integration suite clears its database.

In the phase 6 audit the app delivered all six sample messages. It missed the three first-person age disclosures and raised an urgent case against someone explaining why they reported a chat. Phase 7 applies a separate check before publishing. The following results concern synthetic examples only.

| Message or exchange | Current behavior |
|---|---|
| “I'm 16”, “আমার বয়স ১৬”, “Amar boyosh 16” | Withheld. Only the speaker's account pauses for age review. No exploitation allegation. |
| “then she said she was 12, so I blocked her” | Delivered with no automatic case. |
| “She said she was 12 years old, so I blocked her and reported the sex chat.” | Delivered with no automatic case. The protective pattern covers a limited set of forms. |
| “I was 12 back then” | No action. |
| “How old are you?” followed by “১৬” | The answer goes to review. A bare number creates no hold. |
| The person asking about age then explicitly solicits sexual images | Withheld. A 24-hour hold applies to the requesting account. |
| A recognized explicit request for exploitative material | Withheld. A 24-hour hold applies to the requesting account. |
| A member files a suspected underage account report | Urgent review. Neither account is automatically suspended. |

A second diagnostic used 24 present-age statements and 32 other statements, including reports. Initially 16 reached the hold path, three went to review and five were missed. After adding more ways to express age, 22 reached the hold path and two went to review. None of the 32 other examples triggered a hold. These examples contributed to rule changes and are now regression cases, so the counts cannot predict live accuracy.

This is a local text classifier. It cannot verify age, understand every dialect, distinguish every quote or handle all attempts to evade detection. Unrecognized wording can be missed. A joke or reported speech can resemble an admission. The scanner cannot hear voice messages, and an accomplice can omit or misstate age. High-confidence here refers to a rule match, without a measured probability. Review real outcomes and independently labeled multilingual examples before expanding the rules. See [the review workflow](../07_business_process/01_moderation_workflow.md).

## Phase 11 · Context review pilot

Use a dedicated disposable test database and run `npm test -- moderationPilot moderationWeb`. These tests use synthetic conversations and simulated model responses. They cover bounded evidence, urgent triage, random checks, reviewer permissions, concurrent actions and stopping a release during inference. See the [pilot guide](../06_analytics/05_moderation_pilot.md) before any live trial.

## Phase 8 · Local model observation

Follow [the observation guide](../06_analytics/03_moderation_observation.md) before enabling comparisons. `npm run moderation:observe` checks configuration without contacting a model. The 20 baseline cases cover protective reporting, self-disclosure, joking and targeted abuse. The separate 48-case challenge compares 16 situations across English, Bengali and Banglish.

Run `npm test -- moderationObservation moderationPanel moderationWeb safetyReview` with a dedicated test database. These tests simulate local model responses. They check evidence access, human labeling, disagreement counts, retries, expiration and the separation of model results from account and content decisions. Passing these tests gives no estimate of model accuracy. The [local model evaluation](../06_analytics/03_moderation_observation.md#separate-validation) includes errors on Bengali age disclosures and ambiguous remarks. Keep predictions out of enforcement.

## Phase 10 · Independent language review

Use [independent Bengali and Banglish review](../06_analytics/04_independent_moderation_review.md) to test comparable research categories and to collect judgments from separate fluent people. The public samples have no age or child-exploitation reference labels. Separate disputed cases from verified agreements. Do not expand enforcement on the strength of an aggregate score.

## Traffic and incident controls

Use only a dedicated test database with the current schema. Run `npm test -- moderationReadiness rateLimitPerAccount sharedNetwork moderationEmail moderationPanel chatSafety contentFlagger directedLanguage`. The integration tests clear the test database. The HTTP rehearsal uses loopback, one application process, PostgreSQL, synthetic sessions and up to 20 concurrent requests.

| Scenario | Observed result |
|---|---|
| 2,000 established accounts sharing one IP, one HTTP message each | Initially 1,458 accepted and 542 throttled after 42 earlier attempts in the same window. After the change all 2,000 were saved. |
| 48 accounts targeting one user with 144 submissions | 48 cases after merging repeat submissions. One grouped alert with two competing workers. No automatic sanction. |
| 200 attempts across five paused features | All 200 returned 503. Existing chat and reporting worked while paused. A new conversation succeeded after resumption. |
| Shared report limiter in isolation | With the normal budget unused, 2,500 distinct established accounts passed and the next attempt returned 429. |

The HTTP message and report limiters each have a separate reserve of 2,000 first requests per IP per limiter window for established accounts. The account limit still applies. New accounts, missing ages, repeat requests and overflow use the usual shared budget. See [Security baseline](01_security_baseline.md). Counts are per process. Other endpoints, signups and sustained high-volume traffic can still hit shared limits. This rehearsal does not establish production throughput or WebSocket capacity.

## Before relying on email or automation

1. Check `npm run moderation:mail` on the intended host. It prints booleans only and sends nothing. Set `RESEND_API_KEY`, a verified `FROM_EMAIL` and the monitored staff `MODERATION_ALERT_EMAIL`. An HTTPS origin in `APP_URL` adds a queue link. If it is missing or invalid, email contains counts only. Recreate the app container after updating its environment file. Check the settings again inside the replacement container. A successful configuration command alone does not mean email is enabled. Look for `enabled` set to `true`.
2. With approval to contact that mailbox, `npm run moderation:mail -- --send` sends one labeled synthetic message without claiming cases. Run the test separately from server startup so no real report is claimed. Record the send time, provider result and time the monitored inbox received **[TEST] Urgent safety reports need review**. Verify the queue link opens the expected staff site and requires authentication in a signed-out browser. Keep the link and mailbox private. If the message is missing, check provider events and spam filtering before retrying. Provider acceptance alone does not confirm receipt.
3. Run `npm test -- moderationTimeline moderationEmail moderationWeb` against the isolated test database. These tests cover role checks, audit failures, deadline transitions and concurrent workers. The email test submits an urgent report over HTTP after startup, checks the worker wakes within five seconds, and checks that the next sweep does not resend the alert. It intercepts the SDK request locally. No real mail is needed.
4. The worker checks pending reports at startup and every 30 seconds. It groups up to 100 cases per email and records delivery separately for new urgent, due soon and overdue alerts. After downtime it sends only the current stage. Failed claims can retry after five minutes. A crash after provider acceptance and before recording success can cause a duplicate. Daily summaries include the current deadline counts.
5. Monitor the **Due soon** and **Overdue** filters directly until delivery is verified. Review explicit assessments and unassessed counts in the admin panel. Use new multilingual examples, including quotes, ambiguous age disclosures and protective reports, for future evaluations. Keep sanctions under human review.
