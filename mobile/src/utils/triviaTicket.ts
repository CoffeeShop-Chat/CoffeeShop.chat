/**
 * TriviaBot "perforated ticket" parser — ported from
 * client/src/components/chat/TriviaTicket.tsx#parseTriviaQuestion. TriviaBot
 * sends each question as a fixed-format text message; we parse it client-side
 * so mobile can render numbered, tappable answer keys instead of plain text.
 * Tapping sends the number as a normal chat message (which the bot already
 * handles), so no server/protocol change is needed. Non-matching messages
 * fall back to a plain bubble (parseTriviaQuestion returns null).
 *
 * Pure function, no React Native dependencies — safe to unit test in plain Jest.
 */

export interface TriviaTicketData {
  difficulty: string;
  interest: string;
  question: string;
  options: string[];
}

// Matches: "Here's a(n) {difficulty} question about {interest}:\n\n{question}\n\n
//           1. opt\n2. opt\n...\n\nType the number (1-4) of your answer!"
export function parseTriviaQuestion(
  content: string | null | undefined,
): TriviaTicketData | null {
  if (!content) return null;
  const header = content.match(
    /Here's an?\s+(\w+)\s+question about\s+([^:\n]+):/i,
  );
  if (!header) return null;
  const difficulty = header[1].toLowerCase();
  const interest = header[2].trim();

  const options: string[] = [];
  const optionRe = /^\s*(\d+)\.\s+(.+?)\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = optionRe.exec(content)) !== null) options.push(m[2].trim());
  if (options.length < 2) return null;

  const afterHeader = content.slice((header.index ?? 0) + header[0].length);
  const firstOpt = afterHeader.search(/^\s*\d+\.\s+/m);
  const question = (
    firstOpt >= 0 ? afterHeader.slice(0, firstOpt) : afterHeader
  ).trim();
  if (!question) return null;

  return {difficulty, interest, question, options};
}

/**
 * Where the question that can still be answered is, or -1. Not simply the last
 * message: "help", "score" and the like get a reply without closing the
 * question. An answer closes it at once. Same rule as the website's
 * `activeTriviaIndex` (client/src/components/chat/TriviaTicket.tsx).
 */
export function activeTriviaIndex(
  messages: readonly {senderId: string; content: string}[],
  botId: string,
): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const {senderId, content} = messages[i];
    if (senderId === botId) {
      if (parseTriviaQuestion(content)) return i;
    } else if (
      !/^(?:help|\?|score|stats|interests|set .+|start|yes|play(?: .+)?)$/i.test(content.trim())
    ) {
      return -1;
    }
  }
  return -1;
}
