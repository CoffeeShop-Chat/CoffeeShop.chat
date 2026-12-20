# Context review pilot for direct messages

**Default state is off.** Keep it off until the privacy notice, reviewer coverage and offline testing are ready. The [independent review](04_independent_moderation_review.md) found significant errors in Bengali and Banglish. No score switches on this feature.

## What changes for a participant

After an eligible direct message is saved, a background worker can ask the offline model about the sender’s conduct. A prediction can open a staff case, including an urgent case. It cannot change delivery, contact either person, warn, restrict, ban, or mark a conversation safe. The existing [age and child safety rules](../08_security/05_content_moderation.md) run before publication and can withhold a submission or pause access. Reporting and blocking remain available.

Only new text DMs between people enter the pilot through the HTTP and WebSocket send paths. Messages already routed to the automatic content flagger bypass sampling. No historical backfill, voice processing, posts, bot conversations or IP grouping. A sender with a pending pilot case or one opened in the last 24 hours is excluded.

| Limit | Initial value |
|---|---|
| Random draw using server-generated message IDs | Approximately 5% of eligible messages |
| Workload | Up to 200 jobs in a rolling 24 hours, 30 waiting at once |
| Excerpts per inference | The message plus at most four earlier texts from the same pair over the preceding 30 minutes, each limited to 600 characters |
| Model flags for staff | 12 cases |
| Independent checks | A separate 10% draw on clear and uncertain results, up to two cases |
| Case caps | For each group, count all cases opened in the last 24 hours and any older unresolved cases |

Jobs are best effort. Busy workers can skip samples. Each worker polls every 15 seconds, claims once and ignores jobs older than ten minutes. A request times out after 30 seconds. Failures, missing messages and invalid responses cannot create sanctions. Two instances cannot claim the same job. A stop discards pending samples and invalidates results still in flight. An inference already sent to the local service may finish.

The same loopback service and strict output schema as [closed-case observation](03_moderation_observation.md) apply. Input includes speaker roles and text. The words could identify people even without added IDs. Never enable prompt logging or forward the local endpoint to another service.

The [Bengali and Banglish trials](06_bangla_evaluation.md) keep normalization and experimental instructions offline. Starting the pilot does not apply an experimental prompt.

## How to run a controlled release

1. Check the [local service setup](../03_hosting/07_go_live_checklist.md). Use a dedicated local model tag, record its actual artifact digest and configuration, and verify the same build on every instance. The application compares configured names and revisions. It cannot detect weights replaced under the same name.
2. Run the synthetic evaluation for the candidate and the current model in separate shells. Save the results privately with each artifact digest. An example command follows.

```sh
OLLAMA_NO_CLOUD=1 MODERATION_OBSERVE=1 MODERATION_LOCAL_MODEL='<installed-tag>' \
  npm run --silent moderation:observe -- --run --validation --json
```

3. Compare the same cases, including the matched `--challenge` set. Check false alarms on protective reports, misses on abuse and age, uncertainty, language coverage and failed requests. Use separate, independently adjudicated material to test generalization. Review local service isolation, user disclosure and staffing before a live pilot.
4. Configure `OLLAMA_NO_CLOUD=1`, `MODERATION_LOCAL_MODEL`, `MODERATION_OBSERVE=1`, `MODERATION_AI_PILOT=1` and `MODERATION_PILOT_REVISION` on each server. Choose a unique revision such as the artifact digest. Use 1–64 letters, digits, dots, underscores or hyphens. Restart. Observation also permits optional comparisons on closed ordinary cases.
5. A super admin opens **Moderation → DM review pilot → Review activation**. Check the exact local model, prompt, DM policy and revision, then choose **Start pilot**. Approval persists across restarts for the matching release. An unapproved release cannot process incoming messages. No admin endpoint accepts a model URL, changes server configuration or installs weights.
6. Monitor pending reports, failures, expirations and cap hits. Urgent predictions for age, exploitation and threats use the priority queue and existing alert worker. A full cap can prevent even an urgent prediction opening a case. This sample is unsuitable as the sole child safety control.

**Stop and rollback.** Use **Stop pilot** before changing configuration. This revokes stored approval across instances. Previously filed cases still need human review. To roll back, restore the last evaluated local artifact, revision and compatible prompt and policy code. Restart every instance, repeat the offline check and approve that release. Use the stop control before disabling environment flags because restoring a previously approved configuration can resume it. To stop all model use, also clear the model name, observation flag and pilot settings and restart the servers.

## Human feedback and learning

1. Open **View conversation evidence**. Assess the sender in context. The evidence view is audited. Flag and check cases share the same form. Staff cannot see the exact prediction before closing. Priority can indicate heightened concern.
2. Choose a resolution and record the language and what the evidence shows. A harmless quote, friendly teasing or profanity can be dismissed. A moderator can also dismiss a genuine issue without penalizing the sender. **Insufficient context** is independent of language and action. A warning, 72-hour restriction or ban requires a human finding of a violation.
3. Use **Second review** when another reviewer is available. This moves the case to urgent and requires a different moderator to open the evidence and decide. The first reviewer supplies no label or notes to the second.
4. Super admins can open each release and filter by language. The dashboard groups closed decisions over 30 days by human category. Exact matches use the model’s broader categories. Banter, harmless profanity and protective reports count as clear. Spam and scams map to other harm. A false alarm is a flag dismissed as harmless by the assessment. A wrong issue is a different violation. A miss is a violation found in a check, including when the AI abstained. Uncertain staff labels are counted separately. A private **No**, a dismissal alone or an account action never supplies a training label.
5. Look for repeated disagreements. Ask fluent reviewers to write **new fictional examples** of these patterns without copying, translating or lightly editing private messages. Review the examples independently. Keep final evaluation cases separate from any prompt examples. Update `server/observationPrompt.ts` and increment `observationVersion` when changing the prompt, examples or label mapping. Re-evaluate and explicitly approve the new release. There is no automatic retraining, transcript export, retrieval from private chats or live change to model weights.

These samples are small, capped and selected. Compare similar populations and report counts. High agreement on flags does not measure the proportion of harmful messages caught across all conversations. Review user-filed reports separately through closed-case observation.

## Storage and access

| Record | Contents and lifetime |
|---|---|
| `moderation_pilot_jobs` | Message reference, approval generation, state and time for 24 hours. Deleting a message clears its reference immediately and keeps the job counted toward the cap. |
| `moderation_pilot_reviews` | Report reference, model, release, prediction, optional escalation reviewer and final human label and language. Pending until resolution, then 30 days. Deleting the report removes the row. |
| `user_reports` and `report_evidence` | A pilot case and the same bounded excerpts used for inference. Normal evidence access and retention apply, including 90 days after closure. Deleting a message does not erase evidence already captured. |
| `admin_action_logs` | Activation, stop, evidence views, escalations and human decisions. No model transcript or prediction. |

Cleanup runs hourly, even when sampling is off. Super admin analytics contain grouped counts without message text, report IDs, participant IDs or staff notes. Small groups can still reveal sensitive information. Treat them as private. Keep all real data out of the repository.
