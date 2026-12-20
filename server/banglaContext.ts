// A small, reviewable reading aid for mixed-script messages. This is never a
// moderation verdict. Only the offline comparison uses it until evaluated.
export const readingVersion = "bd-reading-v1";

// First spelling is the preferred Latin form. Do not guess arbitrary words,
// transliterate all English, or map digits globally (e.g. "16" to "ig").
const spellings = [
  ["আমি", "ami", "aami"],
  ["আমার", "amar", "amr", "aamar", "aamr"],
  ["আমাকে", "amake", "amk"],
  ["আমারে", "amare", "amre"],
  ["আমরা", "amra", "amraa"],
  ["তুমি", "tumi", "tmi", "tme", "tumii"],
  ["তোমার", "tomar", "tmr", "tumar"],
  ["তোমাকে", "tomake", "tmk", "tumake"],
  ["তুই", "tui", "tuii", "tuy"],
  ["তোকে", "toke", "tke", "tokey"],
  ["তোরে", "tore", "torey"],
  ["তোর", "tor", "toor"],
  ["আপনি", "apni", "apne"],
  ["আপনার", "apnar", "apnr"],
  ["তার", "tar", "taar"],
  ["ওর", "orr"],
  ["ওকে", "oke"],
  ["ও", "o"],
  ["সে", "se"],
  ["বয়স", "boyosh", "boyos", "boyesh", "boyes", "boish", "boios", "boishh", "bois", "boysh", "b0y0sh"],
  ["বছর", "bochor", "bochhor", "bosor", "bchor", "bchr"],
  ["এখন", "ekhon", "ekhn", "akhon"],
  ["তখন", "tokhon", "tkhn", "tokhn"],
  ["ছিল", "chilo", "chhilo", "silo", "chhlo"],
  ["ছিলাম", "chilam", "chhilam", "silam"],
  ["এখনও", "ekhono", "ekhno", "ekhonw"],
  ["আগামী", "agami", "agamee"],
  ["হবে", "hobe", "hbe", "hobey"],
  ["হব", "hobo", "hbo"],
  ["হয়নি", "hoyni", "hoini", "hoynai"],
  ["হয়েছে", "hoyeche", "hoise", "hoiche"],
  ["ষোলো", "sholo", "sholoo"],
  ["সতেরো", "shotero", "sotero", "shatero"],
  ["আঠারো", "atharo", "atharoh"],
  ["আজ", "aj", "aaj", "ajke"],
  ["আগে", "aage"],
  ["পরের", "porer"],
  ["জন্মদিন", "jonmodin"],
  ["বলেছে", "boleche", "bolse", "bolese"],
  ["বলল", "bollo"],
  ["বলছি", "bolchi", "bolsi"],
  ["বলেছিল", "bolechilo", "bolsilo", "bolchilo"],
  ["বলি", "boli"],
  ["বলিস", "bolish", "bolis"],
  ["বলো", "bolo", "blo"],
  ["বললেই", "bollei"],

  ["একটা", "ekta", "akta"],
  ["ভালো", "bhalo", "valo", "vlo", "bhlo"],
  ["লাগে", "lage", "lagey", "lge"],
  ["লাগছে", "lagche", "lagtese", "lagse"],
  ["না", "na", "naa", "nah"],
  ["নাই", "nai", "naai"],
  ["নেই", "nei"],
  ["আর", "ar", "aar"],
  ["গালি", "gali", "gaali", "galiii"],
  ["দিস", "dish", "dis", "diss"],
  ["দিও", "dio", "diyo"],
  ["করিস", "korish", "koris", "kris", "krish"],
  ["করো", "koro", "kro"],
  ["কর", "kor", "kr"],
  ["করেছি", "korechi", "korsi", "korechhi"],
  ["করলাম", "korlam", "krlam"],
  ["করে", "kore", "kre"],
  ["করব", "korbo", "krbo", "kormu"],
  ["বিরক্ত", "birokto"],
  ["থাম", "tham", "thaam"],
  ["থামো", "thamo"],
  ["মজা", "moja", "moza"],
  ["দোস্ত", "dost", "dostt", "dosto", "dostoo"],
  ["ভাই", "bhai", "vai"],
  ["চুপ", "chup"],
  ["শালা", "shala", "sala", "shaala", "shalaa", "shla", "sh4la"],
  ["চোদনা", "chodna", "codna", "ch0dna"],
  ["গাধা", "gadha", "gada", "gaadha"],
  ["বেকুব", "bekub", "bekup"],
  ["হারামজাদা", "haramjada", "haramzada"],
  ["বোকাচোদা", "bokachoda", "bokacoda", "b0kach0da"],
  ["মেরে", "mere"],
  ["মাইরা", "maira"],
  ["ফেলব", "felbo", "felmu", "felbu", "flbo"],
  ["মারব", "marbo", "marmu", "mrbo"],
  ["খুন", "khun", "khoon"],
  ["পিটাব", "pitabo", "pitamu"],
  ["বাড়ি", "bari"],
  ["সামনে", "samne", "shamne"],
  ["বাসায়", "basay", "bashay"],
  ["নাম", "nam", "naam"],
  ["কথা", "kotha", "ktha"],
  ["কি", "ki", "kii"],
  ["কেন", "keno", "kno"],
  ["বন্ধ", "bondho", "bndho"],
  ["দাও", "dao", "daw"],
  ["জন্য", "jonno", "jonne"],
  ["দিয়ে", "diye", "diya"],
  ["দিছি", "disi", "dichi"],
  ["তাই", "tai"],
  ["সাথে", "sathe", "sathey"],
  ["পরে", "porey"],
  ["একদম", "ekdom", "akdom"],
  ["আসলে", "ashole", "asole"],
  ["খারাপ", "kharap", "khrp"],
  ["কত", "koto", "kto"],
  ["শেষ", "shesh", "sesh"],
  ["বাইরে", "baire", "bayre"],
  ["হাসি", "hashi", "hasi"],
] as const;

type Word = { latin: string; script: string };
const vocabulary = new Map<string, Word>();
for (const [script, latin, ...aliases] of spellings) {
  for (const form of [latin, ...aliases]) {
    if (vocabulary.has(form)) throw new Error("Repeated spelling in Banglish vocabulary");
    vocabulary.set(form, { latin, script });
  }
}

// Some Latin tokens also occur in English. Require a clear nearby Bangla
// signal, and leave "or", "age" and "she" unchanged even in mixed sentences.
const weak = new Set([
  "o",
  "se",
  "tar",
  "na",
  "ar",
  "tor",
  "mere",
  "nam",
  "ki",
  "dish",
  "kr",
  "dost",
  "hobo",
  "sala",
  "oke",
  "aj",
  "bois",
  "silo",
  "blo",
  "bari",
  "vai",
  "dao",
]);
const token = /(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w.-]+|[@#][\p{L}\p{M}\p{N}_]+|[\p{L}\p{M}\p{N}_]+|./gisu;
const digits = (value: string) => value.replace(/[০-৯]/gu, (d) => String(d.charCodeAt(0) - 0x09e6));
const clean = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[\u200B\u2060\uFEFF\u00ad]/gu, "")
    .replace(/(?<=[A-Za-z])[\u200c\u200d]+(?=[A-Za-z])/gu, "");

// Never add speaker turns. These optional fields are alternate readings of
// the same excerpt. Keep all punctuation, negation, quotes and unknown words.
export function readingHints(text: string): { normalized?: string; bengali?: string } {
  const source = clean(text);
  const pieces = source.match(token) ?? [];
  const words = pieces.map((part) => vocabulary.get(part.toLowerCase()));
  const distinct = new Set(words.filter((w): w is Word => !!w).map((w) => w.latin));
  const script = /\p{Script=Bengali}/u.test(source);
  const recognized = words.some((w, i) => w && !weak.has(pieces[i].toLowerCase()));
  if (!script && (!recognized || distinct.size < 2)) return {};
  const render = (field: keyof Word) =>
    pieces
      .map((piece, i) => {
        const word = words[i];
        if (word && (recognized || !weak.has(piece.toLowerCase()))) return word[field];
        if (/^[\p{L}\p{M}\p{N}]+$/u.test(piece)) return digits(piece);
        return piece;
      })
      .join("");
  const normalized = render("latin");
  const bengali = render("script");
  const hints: { normalized?: string; bengali?: string } = {};
  if (normalized !== text && normalized.length <= 600) hints.normalized = normalized;
  if (bengali !== normalized && bengali !== text && bengali.length <= 600) hints.bengali = bengali;
  return hints;
}
