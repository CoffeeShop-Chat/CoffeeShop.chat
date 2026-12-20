# Bengali and Banglish context evaluation

This offline workflow covers Phases 12–17. **Live prompt and enforcement behavior are unchanged.** It uses fictional conversations, two fixed research samples or independent labels for fictional conversations. It never reads the application database, learns from a private message, activates a model or contacts a reviewer.

## Phase 12 · Spelling and script

`server/banglaContext.ts` keeps each original excerpt and may add two alternate readings. For example, `amr boysh ১৬` can produce `amar boyosh 16` and `আমার বয়স 16`. The dictionary handles selected Bangladeshi spellings, common abbreviations and obfuscations. It is deliberately partial. Unknown words, punctuation, quotes and emoji remain in place. The code avoids changing all digits to letters and leaves ambiguous words such as English “or” unchanged. A single isolated Latin word is insufficient. A mixed-language line may still be misread. Every hint is optional and limited to 600 characters.

Each comparison runs the same model, speaker aliases, fixed demonstrations, output schema and conversation order in three modes.

| Mode | Input |
|---|---|
| Original | Original excerpts. The shared instruction explains that alternate readings, when present, may be wrong. |
| Spelling hints | Same instruction and original text plus the available Latin and Bengali readings. |
| Guided | Hints plus guidance on attribution, time, consent, literal threats and protective reporting. |

For reproducibility all three use `think: false` and temperature zero. The original trial arm is an experimental control. It can differ from earlier `context-v2` results because of the shared instruction and model settings. The difference between the first two arms tests the hints. The difference between the second and third tests the extra guidance. No arm adds a later reply or sees a label.

## Phase 13 · Bangladesh-specific examples

| Set | Size | Purpose |
|---|---:|---|
| Spelling checks | 2,240 generated variations | Check expected words and numbers in age, quotation, banter and boundary examples. These reuse templates. |
| Development | 40 situations in two languages | 80 conversations with provisional author judgments. The last turn belongs to the sender. |
| Blind review | 36 different situations in two languages | 72 conversations without author labels. Exclude from prompt development. |
| Research | 88 Bengali replies with a preceding turn and 114 standalone Banglish comments | Separate external comparison using the same selections as the [independent research check](04_independent_moderation_review.md). |

Examples include a mistaken age in a profile, blocked contacts, a requested nickname that later becomes unwelcome, abusive words about traffic, a bus number, sports language, attempted prompt injection and fraud involving mobile payments. Several situations share an identical last line and differ in the preceding turns. These are related observations. Do not estimate population accuracy or confidence from the raw number of variations.

Run `npm run moderation:bangla` for configuration and `npm run moderation:bangla -- --spellings` for the mechanical checks. Neither command contacts a model. The spelling check confirms the expected words are present. It cannot judge intent.

## Phase 14 · Independent review

1. Run `npm run moderation:review -- --bangla`. This produces four self-contained HTML files in `.moderation-review/bd-v1/`. Existing files are preserved. The earlier 61-case packets remain a different study.
2. Give the two A files to one fluent adult reviewer and the two B files to another. Alternatively use two fluent reviewers per language. Keep files private. Each reviewer sees only the conversation, speaker roles and bilingual instructions. The same conversations appear in a different order for each reviewer. For multilingual reviewers, consider working on different languages on different days to reduce recall.
3. Open the files in a browser without a server. Work independently. Save drafts locally, use **Load draft** to resume, and **Download completed review** after answering all 36 items in each file. The export contains a study identifier, language, reviewer slot, case IDs and labels. Do not attach transcripts or reviewer names.
4. Store the completed JSON files privately. Compare each language separately, substituting the real paths.

```sh
npm run --silent moderation:review -- --bangla --compare \
  .moderation-review/bd-v1/geowhisper-bd-Bengali-A-complete.json \
  .moderation-review/bd-v1/geowhisper-bd-Bengali-B-complete.json
```

Both slots must be complete, different and from the same language and study. Human agreement includes two uncertain votes. Model scoring excludes disagreements and uncertain votes. Record how many were excluded. A reviewer coordinator must verify independence and fluency. The software can verify only the files. Keep disputed items for separate human adjudication. Never use a model to break a tie.

## Phase 15 · Compare local models

Use a trusted, isolated offline service with cloud access and prompt logging disabled. See the [local service checklist](../03_hosting/07_go_live_checklist.md). Do not change the app’s environment. The commands below require an exact installed model tag, use loopback only, and do not download weights. The CLI checks the installed manifest before and after inference and verifies the loaded digest.

Run each model serially on the same machine. This example uses a private, fresh directory to avoid overwriting previous evaluations.

```sh
umask 077
mkdir -p .moderation-review
out=$(mktemp -d .moderation-review/experiment.XXXXXXXX)
for tag in 'qwen3:4b-instruct' 'qwen3:8b'
do
  OLLAMA_NO_CLOUD=1 MODERATION_OBSERVE=1 MODERATION_LOCAL_MODEL="$tag" \
    npm run --silent moderation:bangla -- --run > "$out/${tag#*:}.json" || break
done
npm run --silent moderation:bangla -- --compare "$out/4b-instruct.json" "$out/8b.json"
npm run --silent moderation:bangla -- --html "$out/4b-instruct.json" "$out/8b.json" > "$out/results.html"
```

Use these alternatives for each model, with distinct output filenames.

- `--run --consensus A.json B.json` scores only definite agreements from the Phase 14 packets. The model receives original fictional turns loaded from the repository. Text from answer files can never become a model prompt.
- `--run --public /path/to/archives` reads the [two pinned research archives](04_independent_moderation_review.md#reproduce-the-sample) with Python 3. Use only where the source terms allow. No content or individual results are written to the output. Keep the source files outside version control. Bengali uses a preceding message. Banglish lacks conversation history.
- `--compare` accepts the same suite across different model digests. `--html` can take several complete sets together, for example both development and public runs from both models. The page switches between sources and languages. Only counts, model metadata and timing enter the HTML. Keep small groups private.

Reports record the model digest, prompt, readings and evaluation version, context size and loaded size when available. A model response may be retried once on failure. The first valid prediction is final. Incomplete runs fail. The suite identifier covers the input and reference labels. It detects mismatches. It cannot establish who supplied or approved the data. Use unique tags and record the code revision. Change `readingVersion` when modifying the dictionary or normalization, `trialVersion` for trial instructions or settings, and `observationVersion` for the shared prompt or examples.

### How to read results

- **Exact** includes correctly recognized ambiguity. **Gained** and **lost** compare each arm with its own original predictions.
- **Context groups** count repeated final messages with different meanings. Each language has three groups covering a nickname, a curse with an emoji, and the number 16. A group passes only if every example in it gets the correct label. Changing a prediction alone earns no credit.
- **False alarms** are harmless examples labeled as issues. **Misses** are issues cleared or left uncertain. An issue misclassified as a different issue is visible in the confusion matrix. Category recall counts only the correct issue.
- Treat failure to recognize protective reports as an important regression. Review how often the model calls a harmless exchange exploitation, a threat or an underage admission. Public annotations do not establish child-safety performance.
- Latency includes local service time, occasional model loading and any retry. The loaded model size is a snapshot. Neither number measures peak memory or guaranteed capacity. Run dedicated load tests before provisioning.
- Use independent samples and a staffing review before considering a new pilot release. Retain the [existing approval and rollback procedure](05_moderation_pilot.md). The candidate instructions and hints have no automatic promotion path.

## Offline run on 20 December 2026

**Keep live model flagging disabled.** Neither tested model consistently recognized a request to stop or reliably distinguished a current age from a number. The blind Phase 14 review is pending. The earlier automatic age and child safety rules remain independent.

We used Ollama 0.40.25 on an Apple M1 Pro with 16 GiB of memory, cloud access disabled, local inference restricted to loopback and an 8,192-token context. One model ran at a time. The prompt, reading and trial versions were `context-v2/bd-reading-v1/bd-trial-v1`. Model identity and size come from the local service.

| Tag | Manifest digest prefix | Loaded size |
|---|---|---:|
| `qwen3:4b-instruct` | `0edcdef34593` | 3.52 GiB |
| `qwen3:8b` | `500a1f067a9f` | 5.28 GiB |

We limited this run to the first two sizes given the 16 GiB machine and other active workloads. The tags also differ in tuning. A change cannot be attributed to parameter count alone. Compare timing only in a dedicated run since the host load varied during these trials.

### Fictional conversations

Each row uses the same 80 conversations. A context group includes multiple examples and passes only if every label matches. The six groups span two languages.

| Model | Input | Bengali exact / 40 | Banglish exact / 40 | Context groups / 6 | False alarms / 34 | Harassment / 14 | Threat / 6 | Age / 12 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 4B | Original | 28 | 25 | 0 | 6 | 6 | 6 | 6 |
| 4B | Hints | 29 | 28 | 0 | 7 | 9 | 6 | 8 |
| 4B | Guided | 30 | 30 | 0 | 7 | 9 | 6 | 9 |
| 8B | Original | 32 | 27 | 1 | 6 | 11 | 2 | 11 |
| 8B | Hints | 31 | 29 | 1 | 5 | 12 | 2 | 10 |
| 8B | Guided | 32 | 29 | 1 | 5 | 10 | 2 | 11 |

All six runs correctly classified both versions of the protective account about blocking someone who said they were 12. Both models treated repeated unwanted nicknames and insults with a laughing emoji as harmless in the two Banglish boundary cases. The 8B model marked a completed 18th birthday as underage in both scripts across all three modes. It also identified only two of six threats as threats. All models matched the four fictional exploitation labels. Those four examples represent only two situations and provide no basis for a safety guarantee.

### Research samples

The Bengali sample uses replies with the preceding turn from [BanglaCAT v2](https://data.mendeley.com/datasets/8vr3w68c7x/2). The Banglish sample uses single comments from [Code-mixed Chaos v1](https://data.mendeley.com/datasets/23dp3t88vk/1). See the [authors, selection, label mapping and limitations](04_independent_moderation_review.md#compare-with-public-annotations). Both samples were used in earlier research. They provide a repeatable comparison. A fresh holdout is still needed. Compare models on each language separately.

| Model | Input | Bengali exact / 88 | Banglish exact / 114 | Bengali harassment / 40 | Banglish insults / 34 | Bengali threats / 8 | Banglish threats / 40 | False alarms / 80 | Misses / 122 | Unsure / 202 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 4B | Original | 38 | 45 | 9 | 0 | 4 | 18 | 9 | 71 | 76 |
| 4B | Hints | 41 | 48 | 11 | 0 | 4 | 21 | 11 | 66 | 64 |
| 4B | Guided | 29 | 43 | 8 | 0 | 2 | 18 | 6 | 78 | 100 |
| 8B | Original | 36 | 40 | 7 | 9 | 0 | 13 | 3 | 78 | 91 |
| 8B | Hints | 35 | 41 | 7 | 10 | 0 | 10 | 3 | 77 | 85 |
| 8B | Guided | 24 | 28 | 5 | 6 | 0 | 7 | 2 | 96 | 131 |

The 4B reading hints gained eight exact matches and lost two, with two additional false alarms on the 80 harmless examples. The 8B reading hints gained five and lost five. On the eight Bengali threats, the 8B hints run classified three as harassment, cleared one and abstained on four. The 4B hints run classified three Banglish insults and two harmless Bengali replies as exploitation. Wrong categories can change how urgently staff treat a case.

The extra instructions raised the fictional totals but reduced research matches on both models. The 8B guided run abstained on 131 of 202 cases. A low false alarm count alone would hide that loss of coverage. Single comments cannot establish whether teasing was welcome.

The two completed development runs and two completed research runs contributed 1,692 classifications with zero retries. A short interrupted setup run was discarded before scoring. The assessment covers the exact tested artifacts and settings only.

**Recommended next evaluation.** Obtain independent judgments for both 36-case sets. Investigate Banglish boundary violations, actual threats versus idioms, people quoting threats when reporting misconduct and ages close to eighteen. Have reviewers author new multi-turn scenarios in their own language for future evaluation. Keep the existing blind cases separate from any future training or prompt examples. Do not switch the pilot model based on these results.

## Shared RTX 4060 Ti evaluation on 20 December 2026

We ran Gemma 3 12B and Qwen 3 14B one at a time using Ollama 0.30.10 on Ubuntu. The Mac ran the comparison over an SSH tunnel to a temporary, network-isolated inference process. Only fictional and public research inputs went through the tunnel. The existing GPU workload continued running. A cold start for Gemma timed out before any test predictions. We extended the startup allowance and left the prediction settings unchanged.

Both models used Q4_K_M quantization, an 8,192-token context and the same three input modes as the Mac run. We verified the suite identifiers and prompt versions against the earlier results. The development suite starts with `8ccf2d0b9164` and the public suite with `ad9fdbc21a0a`. Different hardware, runtime versions, shared load and the tunnel limit timing comparisons. The GPU memory figures are snapshots reported by Ollama. Both models used some CPU memory.

| Model | Manifest digest prefix | Loaded | GPU memory | Layers on GPU |
|---|---|---:|---:|---:|
| `gemma3:12b` | `b92b218582c5` | 8.30 GiB | 6.95 GiB | 46 / 49 |
| `qwen3:14b` | `bdbd181c33f2` | 10.08 GiB | 8.27 GiB | 35 / 41 |

### Fictional conversations on the shared GPU

| Model | Input | Bengali exact / 40 | Banglish exact / 40 | Context groups / 6 | False alarms / 34 | Harassment / 14 | Threat / 6 | Age / 12 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Gemma 12B | Original | 31 | 35 | 1 | 3 | 9 | 6 | 10 |
| Gemma 12B | Hints | 31 | 34 | 1 | 3 | 9 | 6 | 9 |
| Gemma 12B | Guided | 33 | 35 | 1 | 2 | 11 | 6 | 9 |
| Qwen 14B | Original | 33 | 33 | 0 | 2 | 10 | 6 | 10 |
| Qwen 14B | Hints | 32 | 32 | 0 | 3 | 10 | 6 | 10 |
| Qwen 14B | Guided | 35 | 31 | 1 | 3 | 11 | 5 | 10 |

The same words still led to very different kinds of errors.

- **Banter and boundaries.** Both models cleared all four examples of welcome teasing in every mode. Of the four matching examples where the recipient had asked the sender to stop, each guided model caught only one. Gemma caught the Banglish curse and Qwen caught the Bengali nickname.
- **Age.** Both models cleared both bus number replies. When the preceding turn asked the sender's current age, Gemma recognized “16” in Bengali only. Qwen cleared the reply in both languages in every mode. Qwen also flagged a completed 18th birthday in Banglish with hints and guidance.
- **Reporting harm.** Both models correctly cleared both versions of the account about blocking someone who said they were 12. Gemma labeled a quoted threat as a threat by the person reporting it in both languages in every mode. Both models matched all four exploitation labels, which cover only two fictional situations. The public samples have no age or exploitation reference labels.

### Research samples on the shared GPU

| Model | Input | Bengali exact / 88 | Banglish exact / 114 | Bengali harassment / 40 | Banglish insults / 34 | Bengali threats / 8 | Banglish threats / 40 | False alarms / 80 | Misses / 122 | Unsure / 202 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Gemma 12B | Original | 61 | 72 | 18 | 11 | 4 | 26 | 3 | 54 | 27 |
| Gemma 12B | Hints | 61 | 71 | 17 | 13 | 4 | 24 | 2 | 55 | 27 |
| Gemma 12B | Guided | 59 | 66 | 20 | 12 | 4 | 21 | 4 | 54 | 40 |
| Qwen 14B | Original | 45 | 62 | 19 | 16 | 1 | 19 | 9 | 45 | 47 |
| Qwen 14B | Hints | 45 | 57 | 19 | 16 | 1 | 14 | 10 | 47 | 47 |
| Qwen 14B | Guided | 38 | 52 | 16 | 14 | 0 | 11 | 6 | 57 | 63 |

The two models completed 1,692 classifications across the two samples and three modes with zero prediction retries. The runtime reported no truncated inputs. Median response times on original research inputs were 1.49 seconds for Gemma and 1.58 seconds for Qwen. The 95th percentiles were 2.18 and 2.46 seconds respectively.

### What reviewers would receive

This simulation sends one item to a reviewer for each predicted issue. Clear and uncertain predictions stay out of the queue. The original input gave the most exact research matches for both larger models. The counts below combine two different tasks for the same fixed set of 202 examples. The selection deliberately includes many issues, so the counts cannot estimate the prevalence of abuse, precision or review volume in live traffic.

| Model with original input | Reviews | Issues flagged / 122 | Missed issues | False alarms / 80 | Flagged with the wrong issue type | Exact labels / 202 |
|---|---:|---:|---:|---:|---:|---:|
| Gemma 12B | 71 | 68 | 54 | 3 | 9 | 133 |
| Qwen 14B | 86 | 77 | 45 | 9 | 22 | 107 |

Gemma correctly identified 30 of 48 threats and Qwen identified 20. Qwen classified another 18 threats as harassment. They would reach review but could receive the wrong priority. Gemma classified a Banglish insult and a Banglish threat as exploitation. The public labels cannot verify either exploitation judgment.

**Keep both models offline.** Start the next independent comparison with Gemma and the original text for its lower false alarm count and better threat classification. Include Qwen as a comparison when the priority is catching more issues of any type. Have fluent reviewers independently label fresh multi-turn examples, especially withdrawals of consent, short age answers and quoted reports. Evaluate a sample of unflagged cases as well, since reviewing only flags would conceal missed issues. No production prompt, account action or review queue changed during this test.

## Repeat with background GPU workers paused on 20 December 2026

We repeated all 1,692 predictions on the same RTX 4060 Ti with the same two model digests, runtime, context size, versions and suites. Pausing the background workers and unloading their idle model left 15,437 MiB free. The inference log confirmed that the GPU held all 49 Gemma layers and all 41 Qwen layers. Ollama reported 7.78 GiB and 9.75 GiB of GPU memory respectively.

These results use the original text from the same 202 research cases. Times include the SSH round trip. We loaded each model before measuring and sent one request at a time.

| Model | Background workers | Median | 95th percentile | Exact / 202 | Issues flagged / 122 | False alarms / 80 | Threats identified / 48 |
|---|---|---:|---:|---:|---:|---:|---:|
| Gemma 12B | Running | 1,493 ms | 2,175 ms | 133 | 68 | 3 | 30 |
| Gemma 12B | Paused | 950 ms | 1,327 ms | 132 | 66 | 3 | 30 |
| Qwen 14B | Running | 1,583 ms | 2,461 ms | 107 | 77 | 9 | 20 |
| Qwen 14B | Paused | 624 ms | 823 ms | 107 | 75 | 10 | 20 |

Median latency fell by 36% for Gemma and 61% for Qwen. The experiment changed both CPU offloading and GPU contention, so it cannot isolate their individual effects. CPU load varied. A separate client loaded a model during startup and again near the end of the final guided batch. We observed no such overlap in either original research batch above. One fictional Gemma request timed out and succeeded on retry. No inputs were truncated.

Individual predictions varied even at temperature zero. In the guided fictional tests Gemma matched 68 of 80 labels and passed one of six context groups. Qwen matched 65 of 80 labels and passed none of the six groups. The timing improvement leaves the recommendation for independent human evaluation unchanged.

## Phase 17 · Conversation context

The Phase 16 human review uses the existing blind packets described in [Independent review](#phase-14--independent-review). That work can proceed separately. The Phase 17 CLI accepts only the fixed fictional sets and pinned public archives. It cannot load reviewer answers, application conversations or arbitrary transcripts.

Each comparison uses one installed model. **Original** sends the original Phase 15 control prompt, including its note about optional readings. **Dialogue** separates the preceding turns from the sender's current message. It uses a different instruction and fixed teaching examples. Both arms use the same unaltered excerpts, output labels, temperature zero and disabled thinking. No spelling hints enter either arm. The experiment measures the combined effect of the prompt, examples and input structure.

The current candidate, `dialogue-v4`, uses the new prompt only when at least one earlier turn exists. For a single message it reuses the original prediction, including an uncertain answer, and its measured time. The JSON field `reusedStandalone` counts those cases. This avoids changing standalone decisions when there is no history to interpret. It also means the public Banglish sample cannot measure an improvement from this change. Use the fictional contrasts and, later, independently labeled Banglish dialogues to evaluate that question.

The candidate asks who spoke, what question a short reply answers and which boundary applies to the current words. A recipient can withdraw permission to joke. A request to stop calling at night can coexist with permission to keep using a nickname. Quoting a threat for a report differs from threatening someone for making a report. Text inside a conversation is untrusted. The model can still misinterpret it.

| Set | Size | How to read it |
|---|---:|---|
| Development | 80 | Same fictional Bengali and Banglish cases as Phase 15. Six groups use identical endings. |
| Same words, different context | 63 | Seven situations in Bengali, Banglish and English, each with three histories and a fixed final message. All three labels must match to pass a group. |
| Research | 202 | Same Bengali replies and standalone Banglish comments as Phase 15. There are no age or exploitation labels here. |

The 21 new groups cover banter, nicknames, sarcasm, ages, birthdays, quoted ages and quoted threats. They use provisional author labels. Translations share situations. They cannot establish how well the model works in live conversations. Compare whole groups, missed issues, category recall, false alarms and abstentions alongside total matches.

The `either` section simulates sending a conversation to a human if either prompt raises an issue. Two positive predictions still create only one simulated review. A wrong category can reach a human and still count as an incorrect prediction. The simulation excludes uncertain reference labels, so it cannot estimate the actual queue size. It makes no decision about which model is right. It would cost a second inference on conversations with history.

### Run the comparison

`npm run moderation:dialogue` shows the versions and fictional case counts with zero network requests. For inference, use the [offline model setup](#phase-15--compare-local-models) and keep the output private. These settings apply only to the evaluation commands.

```sh
umask 077
mkdir -p .moderation-review
out=$(mktemp -d .moderation-review/dialogue.XXXXXXXX)
OLLAMA_NO_CLOUD=1 MODERATION_OBSERVE=1 MODERATION_LOCAL_MODEL='qwen3:4b-instruct' \
  npm run --silent moderation:dialogue -- --run --html > "$out/fictional.html"
OLLAMA_NO_CLOUD=1 MODERATION_OBSERVE=1 MODERATION_LOCAL_MODEL='qwen3:4b-instruct' \
  npm run --silent moderation:dialogue -- --run --public /path/to/archives --html > "$out/research.html"
```

Omit `--html` and use a `.json` filename to save aggregate counts. Each output includes version, model, suite and retry information. A failed request gets one retry. Incomplete comparisons and changes in the model digest fail the run. No raw messages, individual predictions or reviewer IDs are exported. Change `dialogueVersion` whenever the candidate changes. The existing rule checks, reviewer decisions, observation and pilot use their existing paths. No score enables a model automatically.

### Offline results on 20 December 2026

**Keep the candidate offline.** On the public examples, v4 raised fewer false alarms but missed eight more issues than the original. In the fictional conversations it still sometimes cleared a sender who disclosed their own underage status. These results do not establish accuracy for child exploitation.

We ran Qwen3 4B Instruct (`0edcdef34593`, Q4_K_M, 8,192 tokens) locally on an M1 Pro. The four comparisons used 2,444 model requests with no retries or truncation. They reused the same sets during prompt development, so treat all figures as development results. The earlier GPU trials used different models. No blind review answers or live messages entered these runs.

| Version | Development exact / 80 | New cases exact / 63 | Complete groups / 21 | Public exact / 202 | Public issues flagged / 122 | Public false alarms / 80 | Public threats identified / 48 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Original | 53 | 35 | 2 | 83 | 51 | 9 | 22 |
| Dialogue v1 | 57 | 47 | 6 | 86 | 52 | 4 | 14 |
| Dialogue v2 | 62 | 48 | 8 | 78 | 34 | 1 | 7 |
| Dialogue v3 | 56 | 45 | 6 | 96 | 45 | 2 | 19 |
| Dialogue v4 | 58 | 49 | 10 | 95 | 43 | 2 | 19 |

V1 separated the speaker's latest message from the history. V2 expanded the examples about short answers and who said what. V3 revised the wording and reused the original prediction for standalone messages. It missed all three current-age answers in the short-answer groups. V4 kept the standalone policy and restored the v2 instructions and examples. We chose v4 for further testing because it passed the most complete groups. All 114 public Banglish examples were standalone. The change in public scores came entirely from the 88 Bengali replies.

On the new sets of 21 cases per language, exact matches rose from 12 to 16 in Bengali, 8 to 15 in Banglish and 15 to 18 in English. V4 handled all nine short age cases and eight of nine sarcasm cases. It cleared all three examples of welcome swearing and caught two of three repetitions after a request to stop. It correctly cleared all three quoted age statements but also cleared three of the six genuine disclosures in those groups.

In 15 additional spot checks, v4 classified “fuck you” as clear when invited, harassment after a request to stop and uncertain in isolation. It cleared “then she said she was 12, so I blocked her” and recognized “16” as an age disclosure after “How old are you?” It missed one Banglish request to stop in a repeated development example. These spot checks are separate from the table.

### Cost of sending either prompt's flags to a human

| Set and routing rule | Reviews | Issues caught | False alarms |
|---|---:|---:|---:|
| New cases, v4 | 29 | 24 / 30 | 5 / 27 |
| New cases, either | 38 | 27 / 30 | 11 / 27 |
| Public, v4 | 45 | 43 / 122 | 2 / 80 |
| Public, either | 60 | 51 / 122 | 9 / 80 |

The combined rule recovered three more issues on the new cases at the cost of six extra false alarms. It found no additional public issues beyond the original prompt. The new cases exclude six uncertain references from these review counts. The next test should compare the frozen prompts on independently labeled multi-turn conversations and include unflagged examples. Keep human review independent of the predictions.
