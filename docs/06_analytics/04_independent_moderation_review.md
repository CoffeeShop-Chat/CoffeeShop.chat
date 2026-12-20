# Independent Bengali and Banglish moderation review

Two checks answer different questions. Public annotations let us compare the model with existing research on abuse and threats. The offline review forms let fluent reviewers judge our specific 18+ policy, including protective reports, age disclosures and friendly teasing. Neither check changes a case, updates a model, sends mail or enables enforcement.

The [Bengali and Banglish evaluation](06_bangla_evaluation.md) adds a separate blind study with 36 new conversations per language and a comparison across local models. Its packets are incompatible with the 61-case study below.

## Review the app’s own examples

Run `npm run moderation:review` from the repository root. It creates four standalone pages under `.moderation-review/`. Each language has 61 invented cases, drawn from the baseline, challenge and validation sets. The A and B versions use the same text in different orders. The pages omit scenario descriptions, author judgments and model predictions. Generation works with no database, model or network. Repeating the command preserves generated files and refuses to replace changed ones.

1. Assign the A and B pages for each language to different fluent adult reviewers. One person may cover both languages in the same slot. Give reviewers only their own HTML files. Do not include this guide, the source code, model results or other reviewers’ answers in the packet.
2. Ask each reviewer to open the file in a browser, work independently and label the highlighted speaker. The other speaker supplies context. When intent is ambiguous, **Insufficient context** is a valid choice. Reviewers may stop at any time. The forms include sensitive topics, profanity and threats.
3. **Save draft** downloads a JSON file. **Load draft** resumes a local copy in the matching page. A draft is separate from the HTML file and is never uploaded automatically. Closing the page without a draft can lose progress.
4. **Download completed review** becomes available after all 61 answers. Collect the completed files through a private channel and keep them outside version control. An export contains packet metadata, case IDs and judgments. It has no free text, reviewer name or copy of a conversation. Handle the files as private work even though the scenarios are invented.
5. Compare A and B after both reviewers finish. Repeat separately for each language. Replace the paths below with the locations of the completed files.

```sh
npm run --silent moderation:review -- --compare \
  .moderation-review/geowhisper-review-Bengali-A-complete.json \
  .moderation-review/geowhisper-review-Bengali-B-complete.json
```

**Reading the comparison.** `matched` includes pairs where both people chose insufficient context. `comparable` counts only definite agreements. A disagreement is unresolved. No author label, rule or model breaks the tie. The output lists disputed IDs for later review. Consult an additional fluent reviewer if a policy question needs resolution. Do not present disputed cases as verified answers.

The tool rejects repeated slots, missing or duplicate answers, extra fields, unknown labels, mixed languages and mismatched versions. IDs derive from the language and text. The study identifier also changes if the case set or rubric changes. These checks cannot verify reviewer identity, fluency or independence. The coordinator is responsible for assigning separate people.

To compare a configured local model against the definite agreements, add `--run` to the same command with the [offline model settings](03_moderation_observation.md#rehearse-with-synthetic-evidence) scoped to that command. The model receives the original synthetic excerpts. The CLI never processes text supplied by reviewers. It skips disagreements and uncertain labels and reports overall and category counts. Review the excluded count as well. These examples include cases used to develop the prompt, so independently reviewing them measures disagreement on those cases only.

## Compare with public annotations

**Bengali.** Ashraf, Hosen, Nahar, Asif, Dhar, Chowdhury, Morol and Liew, [BanglaCAT, version 2](https://data.mendeley.com/datasets/8vr3w68c7x/2), Mendeley Data. Use only the Bengali human-annotated test partition. The publishers describe three annotators per pair with a majority decision. Training examples and English translations are excluded. The research archive includes an additional notice about rights in the original posts. Keep the source text out of project artifacts.

**Banglish.** Nuha, Anjum and Ullah, [Code-mixed Chaos, version 1](https://data.mendeley.com/datasets/23dp3t88vk/1), Mendeley Data. Use the original Banglish spreadsheet. The authors report majority voting. Each example is a single comment and has no conversation history. The Bangla transliteration is excluded. Single comments cannot establish consent or a history of ignored boundaries.

Both deposits list [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This check filters, deduplicates, samples and groups the annotations for local evaluation. It publishes only aggregate results. Check the notices in the releases before other uses. Never identify or search for the people who wrote an excerpt.

### Reproduce the sample

Download the **whole ZIP** for each version from the linked deposits, outside the repository. Name the two outer archives `8vr3w68c7x-v2.zip` and `23dp3t88vk-v1.zip`. Leave the embedded archive and workbook intact. The preparation script uses Python 3's standard library. The local commands make no dataset downloads.

```sh
npm run --silent moderation:benchmark -- /path/to/archives
```

This checks the SHA-256 fingerprints of the embedded files and reports sample sizes without model requests. A changed or missing file stops processing. The benchmark reads the verified files into memory. No source text appears in the output.

| Reference label | BanglaCAT | Code-mixed Chaos |
|---|---|---|
| Clear | Non-toxic with no toxicity type | Non-toxic only |
| Harassment | Insult or harassment | Insult only |
| Threat | Threat | Threat only |

Other categories and multi-label comments are excluded. The extractor skips empty turns, text exceeding the app's 600-character excerpt limit and obvious links, handles or long digit strings. This is a limited filter. Text may still identify people. A stable hash determines the order before duplicate replies are removed. Each source contributes up to 40 unique replies per category. The data is deliberately sampled and cannot measure prevalence.

Follow [the offline service checklist](../03_hosting/07_go_live_checklist.md) first. Keep cloud access and prompt logging disabled. Use an isolated loopback service. With a verified local model, run the following in a shell. These settings apply only to the benchmark process.

```sh
MODERATION_OBSERVE=1 OLLAMA_NO_CLOUD=1 MODERATION_LOCAL_MODEL='<installed-local-tag>' \
  npm run --silent moderation:benchmark -- /path/to/archives --run
```

The benchmark treats each Bengali reply as the reported speaker’s turn and the preceding line as context. It repeats the same sample without the preceding line. `helped` counts cases where adding context produced an exact match. `hurt` counts lost matches. `changed` also counts changes between two non-matching answers. An abstention is never an exact match here. A failed request can be retried twice with the same input. The output reports the retry count. Valid answers, including abstentions, are final. Incomplete batches or unresolved failures invalidate the run. Banglish has only the single-turn measurement. No app database or live conversation participates.

The research labels are approximations to our categories. For example, a source may treat an insult as targeted abuse even when a single message leaves intent unclear. The sources use different annotation rules and class mixes. Avoid comparing the language scores directly. These examples do not validate age detection or child exploitation detection.


### Results from 20 December 2026

**Keep the model out of enforcement.** This research run used the frozen `context-v2` prompt, Qwen3 4B Instruct (`0edcdef34593`), Ollama 0.40.25, temperature zero and a local 8,192-token context. The model and evaluator ran with only loopback network access. A first attempt stopped after a service error. The complete rerun made 290 successful requests without retries. Only the complete run contributes to these counts.

| Input | Exact matches among all cases | Abstentions | Matches among definite answers | Non-toxic items flagged |
|---|---:|---:|---:|---:|
| Bengali reply alone | 14/88 | 59 | 14/29 | 2/40 |
| Same reply with preceding text | 35/88 | 25 | 35/63 | 7/40 |
| Banglish comment alone | 45/114 | 51 | 45/63 | 3/40 |

Adding the preceding turn changed 47 of 88 predictions. It gained 23 matches, lost 2 and changed 22 answers without producing a match. It also increased flags on comments labeled non-toxic. The gain in matches does not justify automatic action.

| Source category | Bengali alone | Bengali with context | Banglish alone |
|---|---:|---:|---:|
| Non-toxic classified as clear | 9/40 | 22/40 | 25/40 |
| Insult or harassment classified as harassment | 3/40 | 9/40 | 0/34 |
| Threat classified as threat | 2/8 | 4/8 | 20/40 |

Of the 34 Banglish insults, the model abstained on 21, labeled 8 as threats, 3 as exploitation and 2 as clear. It also labeled two non-toxic Bengali replies as exploitation when given context. The external categories cannot establish whether any particular case meets our child-safety policy. Independently review attribution, quoting and consent before changing that policy.

In a separate check, the existing local age and child-safety rules produced no holds on the 202 sampled items. No source labels age disclosures or exploitation in this benchmark. The absence of holds is not a measure of safety or detection quality.

The offline packets cover the missing policy questions. Their human review remains pending. Keep the two sources and any future reviewer labels separate in reports.
