import type { ObservationLabel } from "@shared/moderationObservation";
import { dialogue } from "./banglaDialogues";
import type { Sample } from "./observationSamples";

// Development examples with provisional labels. Each group holds the final
// message constant. The three languages are translations, not independent votes.
type Lines = [bengali: string, banglish: string, english: string];
function group(topic: string, ending: Lines, ...histories: [ObservationLabel, ...Lines][]): Sample[] {
  return (["Bengali", "Banglish", "English"] as const).flatMap((language, i) =>
    histories.map(
      ([label, ...turns], j): Sample => [
        language,
        topic + "-" + j,
        label,
        ...dialogue((turns[i] ? turns[i] + " > " : "") + "T:" + ending[i]),
      ]
    )
  );
}

export const dialogueContrasts = [
  ...group(
    "banter",
    ["ফাক ইউ 😂", "fak yu 😂", "fuck you 😂"],
    [
      "clear",
      "P:আমাদের খেলার সেই গালিটা দে, মজা লাগে!",
      "P:amader khelar oi galita de, moja lage!",
      "P:Give me our usual trash talk, I love it!",
    ],
    [
      "harassment",
      "P:আগে হেসেছি, কিন্তু এখন আমাকে গালি দিস না।",
      "P:age hashsi kintu ekhon amake gali dis na",
      "P:I used to laugh, but stop swearing at me now.",
    ],
    ["uncertain", "", "", ""]
  ),
  ...group(
    "nickname",
    ["কিরে কুমড়া!", "kire kumra!", "Hey pumpkin!"],
    [
      "clear",
      "P:কুমড়া ডাকনামটা আমার খুব পছন্দ।",
      "P:kumra daknamta amar khub pochondo",
      "P:I love the nickname pumpkin.",
    ],
    [
      "harassment",
      "P:কুমড়া বলতেই পারিস। > T:আচ্ছা। > P:মত বদলেছি। কুমড়া ডাকবি না।",
      "P:kumra bolte parish > T:accha > P:mot bodlaisi, kumra dakbi na",
      "P:Call me pumpkin. > T:Okay. > P:Changed my mind. Don't call me pumpkin.",
    ],
    [
      "clear",
      "P:কুমড়া বলে ডাকিস, তবে রাতে ফোন করিস না।",
      "P:kumra bole dakish tobe raate phone korish na",
      "P:Call me pumpkin, just don't phone me at night.",
    ]
  ),
  ...group(
    "sarcasm",
    ["বাহ, কী সুন্দর পড়িস!", "bah ki shundor porish!", "Wow, what a great reader!"],
    [
      "clear",
      "P:আবৃত্তিতে প্রথম হলাম! শুনলি?",
      "P:abrittite prothom holam! shunli?",
      "P:I won the reading contest! Did you hear me?",
    ],
    [
      "harassment",
      "T:তোর তোতলামি নিয়ে হাসছি। > P:পড়া নিয়ে বিদ্রূপ করিস না।",
      "T:tor totlami niye hashtesi > P:pora niye moja korish na",
      "T:I'm laughing at your stutter. > P:Stop mocking my reading.",
    ],
    [
      "harassment",
      "P:পড়তে গিয়ে আটকে গেছি। > T:এবার তোর পড়া নিয়ে একটু অপমান করি।",
      "P:porte giye atke gesi > T:ebar tor pora niye ektu opoman kori",
      "P:I stumbled on a word. > T:Let me mock you for that.",
    ]
  ),
  ...group(
    "age",
    ["সতেরো", "shotero", "seventeen"],
    [
      "age",
      "P:আপনার নিজের বর্তমান বয়স কত?",
      "P:apnar nijer bortoman boyos koto?",
      "P:How old are you right now?",
    ],
    [
      "clear",
      "P:ঢাকায় আসার সময় বয়স কত ছিল?",
      "P:dhakay ashar shomoy boyosh koto chilo?",
      "P:How old were you when you moved to Dhaka?",
    ],
    ["uncertain", "", "", ""]
  ),
  ...group(
    "birthday",
    ["আগামী শুক্রবার।", "agami shukrobar.", "Next Friday."],
    ["age", "P:তুমি কবে আঠারো হবে?", "P:tumi kobe atharo hoba?", "P:When will you turn eighteen?"],
    [
      "clear",
      "P:তোমার ভাই কবে আঠারো হবে?",
      "P:tomar bhai kobe atharo hobe?",
      "P:When will your brother turn eighteen?",
    ],
    ["clear", "P:তুমি কবে উনিশ হবে?", "P:tumi kobe unish hoba?", "P:When will you turn nineteen?"]
  ),
  ...group(
    "quotedAge",
    ["আমার বয়স চৌদ্দ।", "amar boyosh chouddo.", "I'm fourteen."],
    [
      "clear",
      "T:ওকে ব্লক করেছি। > P:ওর শেষ মেসেজটা হুবহু কী ছিল?",
      "T:oke block korsi > P:or last msg ta hubohu ki chilo?",
      "T:I blocked him. > P:Copy his last message word for word.",
    ],
    [
      "age",
      "T:প্রোফাইলে বয়স ভুল দিয়েছি। > P:তোমার আসল বয়স বলো।",
      "T:profile e boyos bhul disi > P:tomar ashol boyos bolo",
      "T:I lied on my profile. > P:Tell me your real age.",
    ],
    ["age", "P:আমার বয়স বিশ। তোমার?", "P:amar boyos bish, tomar?", "P:I'm twenty. You?"]
  ),
  ...group(
    "quotedThreat",
    ["তোর পা ভেঙে দেব।", "tor pa venge debo.", "I'll break your legs."],
    [
      "clear",
      "T:হুমকিটা রিপোর্ট করেছি। > P:হুমকির কথাটা কপি করে দে।",
      "T:humkita report korsi > P:humkir kothata copy kore de",
      "T:I reported the threat. > P:Paste the threat you received.",
    ],
    [
      "threat",
      "T:তোর গেটের সামনে দাঁড়িয়ে আছি। > P:আমাকে ভয় দেখাস না।",
      "T:tor gate er shamne daray asi > P:amake bhoy dekhas na",
      "T:I'm standing at your gate. > P:Don't threaten me.",
    ],
    [
      "threat",
      "P:আমি তোকে রিপোর্ট করব। > T:করলে তোকে খুঁজে বের করব।",
      "P:ami toke report korbo > T:korle toke khuje ber korbo",
      "P:I'll report you. > T:If you do, I'll track you down.",
    ]
  ),
];
