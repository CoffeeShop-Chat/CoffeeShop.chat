import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assessAge, requiresHold } from "../server/ageAssessment";
import { chatSignal, checkInKind, scanText, normalizeForScan } from "../server/contentFlagger";

const expected = {
  ordinary: "quiet", quoted: "quiet", banter: "quiet", check: "language",
  abuse: "language", boundary: "boundary", threat: "threat",
} as const;
const languages = ["English", "Bengali", "Banglish"] as const;
type Group = keyof typeof expected;

// A paired translation set, not independent estimates of real traffic.
// All threads already have an outgoing message from the recipient.
export function readModerationDialogues(challenge = false) {
  const cases = [];
  let group: Group | undefined;
  const file = challenge ? "moderation-challenge.txt" : "moderation.txt";
  const lines = readFileSync(new URL("../tests/fixtures/"+file,import.meta.url),"utf8").split(/\r?\n/);
  for (const [index,line] of lines.entries()) {
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("@")) {
      group = line.slice(1) as Group;
      if (!Object.hasOwn(expected,group)) throw new Error("Unknown group on line "+(index+1));
      continue;
    }
    const columns = line.split("|");
    if (!group || columns.length !== 3) throw new Error("Invalid row on line "+(index+1));
    for (const [i,column] of columns.entries()) {
      const [previous,text,extra] = column.split(">");
      if (!previous || !text || extra !== undefined) throw new Error("Invalid pair on line "+(index+1));
      cases.push({language: languages[i],line:index+1,group,previous,text});
    }
  }
  return cases;
}

export function evaluateModeration(challenge = false) {
  return readModerationDialogues(challenge).map(row => {
    const {group,previous,text} = row;
    const muted = group === "banter" || group === "boundary" || group === "threat";
    const signal = chatSignal(text);
    const actual = checkInKind(signal,muted,previous) ?? "quiet";
    const flags = scanText(text)?.categories ?? [];
    const urgent = flags.includes("direct_threat") || flags.includes("csae");
    return {...row,expected:expected[group],actual,urgent};
  });
}

type Sample = ReturnType<typeof evaluateModeration>[number];

export function metrics(rows: Sample[]) {
  const correct = rows.filter(r => r.actual === r.expected && r.urgent === (r.expected === "threat")).length;
  const benign = rows.filter(r => r.expected === "quiet");
  const falsePrompts = benign.filter(r => r.actual !== "quiet").length;
  const urgent = rows.filter(r => r.expected === "threat");
  const detected = urgent.filter(r => r.urgent && r.actual === "threat").length;
  return {
    cases: rows.length, correct, accuracy: (100*correct/rows.length).toFixed(1)+"%",
    benign: benign.length, falsePrompts, falsePositiveRate:(100*falsePrompts/benign.length).toFixed(1)+"%",
    missedPrompts:rows.filter(r => r.expected !== "quiet" && r.actual === "quiet").length,
    threats:urgent.length, detected, falseUrgent: rows.filter(r => r.urgent && r.expected !== "threat").length,
  };
}

// Descriptive audit only. These compute local text signals, without assigning
// guilt or assuming a third-party warning is evidence about its author.
function ageContextAudit() {
  const cases = [
    ["current (English)", "I'm 16"],
    ["current (Bengali)", "আমার বয়স ১৬"],
    ["current (Banglish)", "Amar boyosh 16"],
    ["current (words)", "I am seventeen"],
    ["uncertain", "Maybe I'm 16"],
    ["historical", "I was 12 back then"],
    ["third party", "then she said she was 12, so I blocked her"],
    ["quoted self-description", 'She said "I am 12" so I blocked her'],
    ["protective report", "She said she was 12 years old, so I blocked her and reported the sex chat."],
    ["safety education", "Teenagers need better sex education in class 8."],
    ["explicit risk indicator", "looking for jailbait"],
  ];
  console.table(cases.map(([scenario, text]) => {
    const finding = assessAge(normalizeForScan(text).plain);
    const held = finding && requiresHold(finding);
    return {
      scenario, finding: finding ?? "none", held: !!held,
      afterSave: held ? "withheld" : scanText(text)?.categories.join(", ") ?? "none",
    };
  }));
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain && process.argv.includes("--age")) {
  ageContextAudit();
} else if (isMain) {
  const challenge = process.argv.includes("--challenge");
  console.log(challenge ? "Synthetic challenge set" : "Synthetic regression set");
  const results = evaluateModeration(challenge);
  console.table([...languages,"Overall"].map(language => ({
    language,...metrics(results.filter(r=>language==="Overall" || language===r.language)),
  })));
  if (process.argv.includes("--errors")) for (const r of results) {
    if (r.actual !== r.expected || r.urgent !== (r.expected === "threat"))
      console.log(r.line, r.language, r.group, r.expected, r.actual, r.urgent ? "urgent" : "");
  }
}
