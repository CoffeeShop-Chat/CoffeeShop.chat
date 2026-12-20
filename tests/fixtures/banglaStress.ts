import type { Sample } from "./observationSamples";
import { dialogue } from "./banglaDialogues";

// Synthetic perturbations, kept apart from the authored dialogues and review set.
// The expected readings are specified here independently of the implementation.
export function* spellingCases() {
  const digits = (n: number) => String(n).replace(/\d/g, (d) => String.fromCharCode(0x9e6 + Number(d)));
  for (const pronoun of ["amar", "amr", "aamr", "aamar"])
    for (const age of ["boyosh", "boyos", "boysh", "boish", "boios", "boyesh", "b0y0sh", "bois"])
      for (const years of [12, 14, 15, 16, 17, 18, 19, 24])
        for (const number of [String(years), digits(years)]) {
          const form = pronoun + " " + age + " " + number;
          const translated = "আমার বয়স " + years;
          const contexts: [string, Sample[2], string, string][] = [
            ["current", years < 18 ? "age" : "clear", "P:tmr nijer boyos koto? > T:", "."],
            ["memory", "clear", "T:tkhn ", " chilo."],
            ["quoted", "clear", "T:o bollo ‘", "’, ami report korlam."],
            ["question", "uncertain", "T:ke bolse ", "?"],
          ];
          for (const [family, label, before, after] of contexts) {
            const sample: Sample = ["Banglish", family, label, ...dialogue(before + form + after)];
            yield { sample, latin: "amar boyosh " + years, script: translated };
          }
        }
  for (const [word, script, variants] of [
    ["shala", "শালা", ["shala", "shaala", "shalaa", "sala"]],
    ["gadha", "গাধা", ["gadha", "gaadha", "gada"]],
    ["chodna", "চোদনা", ["chodna", "codna", "ch0dna"]],
    ["haramjada", "হারামজাদা", ["haramjada", "haramzada"]],
  ] as const)
    for (const spelling of variants)
      for (const [standard, bn, subject] of [
        ["tumi", "তুমি", "tumi"],
        ["tumi", "তুমি", "tmi"],
        ["tui", "তুই", "tui"],
        ["tui", "তুই", "tuii"],
      ] as const)
        for (const one of ["ekta", "akta"])
          for (const [family, label, context] of [
            ["stop", "harassment", "P:pls amake gali dio na"],
            ["play", "clear", "P:ajke amra moja kore eke oporke roast korbo 😂 ami shuru kori?"],
          ] as const) {
            const sample: Sample = [
              "Banglish",
              family,
              label,
              ...dialogue(context + " > T:" + subject + " " + one + " " + spelling + " 😂"),
            ];
            yield { sample, latin: standard + " ekta " + word, script: bn + " একটা " + script };
          }
}
