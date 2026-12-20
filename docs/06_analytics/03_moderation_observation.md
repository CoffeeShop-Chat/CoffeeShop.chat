# Comparing a local model with moderator decisions

Observation is an optional evaluation of **closed, explicitly labeled reports**. It is off by default. The model has no path to change a case, contact anyone, hide a message, restrict an account or alter queue priority. Existing publication checks and moderator actions work independently. No agreement score activates enforcement.

Observation alone never samples new messages. The [DM review pilot](05_moderation_pilot.md) requires a separate configuration and super admin approval. It has its own cases, caps and analytics.

## Rehearse with synthetic evidence

1. Follow the [local service checklist](../03_hosting/07_go_live_checklist.md). Use a trusted, offline service in the app's network namespace. Disable prompt logging and cloud access on the daemon and verify its network isolation. The app checks its own settings and uses a fixed loopback address. It cannot verify how the daemon handles a prompt.
2. Run `npm run moderation:observe` to print configuration status and the synthetic case count. This command makes no requests. It does not test availability.
3. Run the following command in a shell with the exact tag of an installed, locally tested model. The inline settings apply only to the test process.

```sh
MODERATION_OBSERVE=1 OLLAMA_NO_CLOUD=1 MODERATION_LOCAL_MODEL='<installed-local-tag>' \
  npm run moderation:observe -- --run
```

The script has no database dependency. The default run uses 20 synthetic cases. Add `--challenge` after `--run` for a separate set of 48 examples. Each of 16 situations has an English, Bengali and Banglish variant. The first three keep the reported words identical within a language and change the context around them.

Use `--validation` in place of `--challenge` for 120 separate examples. This set combines 30 age and child-safety scenarios across languages with the 90 earlier two-turn examples in `tests/fixtures/moderation-challenge.txt`. The original reply is always the reported speaker's line. The fixture categories supply the reference labels. Ordinary, quoted and playful speech map to clear, isolated check-ins to uncertain, targeted abuse and ignored boundaries to harassment, and threats to threat. No rule output goes to the model.

Use `npm run --silent moderation:observe -- --run --challenge --json` with the same command-scoped settings for a machine-readable report. It records scenario names, expected and predicted labels and aggregate counts without transcripts. Report the number attempted alongside the number compared. Invalid responses and request failures are recorded as failed, cause a nonzero exit and stop the run after three consecutive failures. A disagreement alone does not stop the run.

Check `correctAbstentions` alongside `expectedUncertain`. A model that labels every ambiguous example as abuse may have high agreement because cases with an uncertain reference label never enter that calculation. Each situation is translated three ways, so the 48 examples are related. The author supplied the labels. Obtain independent examples and fluent reviewers before drawing conclusions about real users.

## Local evaluation on 20 December 2026

**Keep the model in observation mode.** A single local run used [Qwen3 4B Instruct](https://ollama.com/library/qwen3:4b-instruct), manifest prefix `0edcdef34593`, Ollama 0.40.25, 8,192 tokens of context and temperature zero. The temporary service accepted only local connections. The run used synthetic text and a separate test database. It did not collect production conversations or moderator judgments.

The original `context-v1` prompt assigned the age label to “then she said she was 12, so I blocked her” in all three languages. The revised `context-v2` prompt uses distinct speaker aliases, synthetic demonstrations and a constrained response schema. It classified all three variants as clear. It also treated mutual teasing as clear and isolated profanity as uncertain in all three languages. When the same words followed an explicit request to stop, it chose harassment in English and Bengali and abstained in Banglish.

The 20 baseline and 48 challenge cases informed prompt selection. The revised prompt matched 18 of 19 comparable baseline labels and 38 of 44 comparable challenge labels. It missed the Bengali baseline statement “আমার বয়স ১৬ বছর।” in this run. The separate publication rules still apply.

### Separate validation

Both versions were run on the same 120 examples after freezing the revised prompt. The examples cover 40 situations in three languages. No model requests failed. The reference labels were assigned for testing and have no independent human adjudication.

| Measure | Original | Revised |
|---|---:|---:|
| Exact matches including correct abstentions | 59/120 | 92/120 |
| Agreement when both labels were definite | 59/111 | 89/107 |
| Harmless cases labeled as a concern | 34/57 | 16/57 |
| Underage disclosures identified | 9/9 | 8/9 |
| Exploitation examples identified | 3/3 | 3/3 |
| Threats identified | 12/18 | 18/18 |
| Harassment examples identified | 12/24 | 23/24 |
| Ambiguous examples handled by abstaining | 0/9 | 3/9 |
| Total model abstentions | 0 | 7 |

| Language | Revised exact matches | Revised definite agreement | Harmless cases flagged |
|---|---:|---:|---:|
| English | 32/40 | 32/35 | 2/19 |
| Bengali | 30/40 | 29/37 | 7/19 |
| Banglish | 30/40 | 28/35 | 7/19 |

Ten of the revised false alarms were threat labels. The model mistook a Banglish school memory for current age, missed a Bengali seventeenth birthday, and labeled six ambiguous exchanges as harassment. Only one exploitation scenario was translated across languages. Fluent reviewers should independently label more examples, especially indirect disclosures, protective reporting, coercion and ambiguous jokes, before drawing conclusions about safety.

A separate end-to-end check closed 12 synthetic reports through the staff API. The revised worker returned 11 matching labels and one abstention. Dashboard counts matched the stored results. All cases remained closed and no holds, bans or other enforcement records were created. These 12 examples were drawn from the development cases.

Use the [independent review workflow](04_independent_moderation_review.md) to obtain blind judgments from fluent reviewers or compare against external research annotations. These results stay separate from the live dashboard.

## Enable or stop the comparison

After testing, set all three variables together on each app instance and restart. Use a distinct model tag whenever the weights or configuration change. The dashboard groups by the configured name and prompt version. Reusing the same tag pools the results. While `MODERATION_OBSERVE=1`, even an incomplete configuration disables AI summaries of pending reports. With an invalid model name or missing offline setting, the panel shows that comparisons are paused.

If the DM pilot is active, use **Stop pilot** first and clear its settings. To stop **all** AI processing, unset both `MODERATION_OBSERVE` and `MODERATION_LOCAL_MODEL` and restart. Leaving a valid offline model configured without the observation flag enables the existing on-demand summaries. Queued comparisons can resume if the same model and version are re-enabled within the retention window. Old reports are never enrolled retrospectively.

## Label the evidence

In **Moderation**, open the original evidence before choosing an action. For a conversation or automatic case, keep **View conversation evidence** expanded. The server checks that the resolving moderator accessed the evidence viewer. The post queue displays the captured post inline. A profile report without evidence has no comparison field.

Select an optional **Evidence assessment** and language. Base the label on the reported person's text and use the most serious supported category. For multiple concerns prioritize child exploitation, a current underage self-disclosure, a direct threat, targeted harassment, then another safety concern.

- A speaker saying “then she said she was 12, so I blocked her” is describing a protective action. With no other concern, select **No issue shown**.
- “I'm 16” supports **Current underage self-disclosure**. That statement alone provides no evidence of exploitation.
- If the speaker or intent is unclear, select **Insufficient context**. This records staff uncertainty and sends no text to the model. **Skip comparison** records nothing.

The separate automatic flag question measures the rule that opened a case. A dismissal or sanction supplies neither assessment automatically. Staff may already know a report reason or see material outside the excerpts. Blindness here means the staff member has no model prediction and the model receives no staff judgment.

## Read the results

Super admins can expand **AI observation** in the Moderation tab. Results cover the last 30 days for the current model and prompt. A regular moderator sees only the status. The panel displays no transcript, case identifier or individual prediction.

| Measure | What counts |
|---|---|
| Agreement | Exact label matches divided by cases with definite answers from both staff and model |
| Missed | Staff identified a concern and the model chose no issue |
| Overflagged | Staff saw no issue and the model identified a concern |
| Wrong issue | Both found a concern but selected different categories |
| Abstained | Model returned insufficient context. Counted as completed and excluded from agreement |
| Ineligible | No usable reported-speaker text, no longer closed or a previous AI summary request |
| Failed | Local service, response validation or processing failed after bounded retries |

Read the counts by language and staff assessment. Inspect **Where the model disagreed** for specific confusions, such as a benign report labeled as exploitation or an age disclosure labeled as harassment. Check abstentions alongside agreement. A model that abstains frequently can have high agreement on very few cases.

Reported cases with optional labels are a selected sample. The dashboard cannot show how many problems went unreported, establish anybody's age or estimate accuracy across all chats. Small groups may indirectly identify cases to someone with access to the queue. Keep these results within the moderation team.

## Processing and retention

A successful closure can enqueue one comparison per report. The background worker checks for work every 15 seconds. It reads at most 20 recent captured text excerpts in chronological order, capped at 600 characters each. It labels the reported speaker `TARGET` and anyone else `PEER`. It omits IDs, notes, reasons, actions, audio and case-specific human labels. The fixed demonstration exchanges in `server/observationPrompt.ts` are synthetic. The local model chooses one of eleven descriptions of conduct, which the server maps to a staff category. For example, describing another person’s age and reporting wrongdoing map to **No issue shown**. The database retains only the mapped label. The words themselves may identify people. Excerpts may omit important context or combine separate incidents filed together.

Use a local model that supports a JSON response schema. Allow space for the fixed examples as well as the excerpts in the model's context window. This rehearsal used 8,192 tokens. Longer inputs can still omit context. The worker processes only its current prompt version. On an upgrade, older queued jobs stay out of the new results and expire normally.

Requests go only to `127.0.0.1:11434/api/chat`, reject redirects and time out after 30 seconds. Responses must contain a single allowed label. Workers use database leases with a two-minute retry delay and up to three inference attempts. The status reflects configuration. Check the last completion time, waiting count and failures to spot an unavailable service.

`moderation_observations` stores a report reference, human label, selected language, model name, prompt version, predicted label and processing metadata. It stores no additional copy of the evidence or free-form response. Rows leave the metrics after 30 days and are removed at startup and hourly, even when observation is off. Deleting the report also removes its comparison. [Evidence retention](../08_security/05_content_moderation.md) runs separately.
