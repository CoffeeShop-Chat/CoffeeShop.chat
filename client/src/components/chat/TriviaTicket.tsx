/**
 * TriviaBot "perforated ticket" (handoff screen-chat.jsx ScreenChatTrivia) — the
 * signature chat surface. TriviaBot sends each question as a fixed-format text
 * message; we parse it client-side and render numbered, tappable answer keys.
 * Tapping sends the number as a normal message (which the bot already handles),
 * so no server/protocol change is needed. Non-matching messages fall back to a
 * plain bubble (parseTriviaQuestion returns null).
 */

export interface TriviaTicketData {
  difficulty: string;
  interest: string;
  question: string;
  options: string[];
}

// Matches: "Here's a(n) {difficulty} question about {interest}:\n\n{question}\n\n
//           1. opt\n2. opt\n...\n\nType the number (1-4) of your answer!"
export function parseTriviaQuestion(content: string | null | undefined): TriviaTicketData | null {
  if (!content) return null;
  const header = content.match(/Here's an?\s+(\w+)\s+question about\s+([^:\n]+):/i);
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
  const question = (firstOpt >= 0 ? afterHeader.slice(0, firstOpt) : afterHeader).trim();
  if (!question) return null;

  return { difficulty, interest, question, options };
}

// Commands that do not advance the server's current question can be
// interleaved with any number of bot replies. A real answer locks it at once.
export function activeTriviaIndex(messages: readonly { senderId: string; content: string }[], botId: string) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const { senderId, content } = messages[i];
    if (senderId === botId) {
      if (parseTriviaQuestion(content)) return i;
    } else if (!/^(?:help|\?|score|stats|interests|set .+|start|yes|play(?: .+)?)$/i.test(content.trim())) {
      return -1;
    }
  }
  return -1;
}

export function TriviaTicket({
  data,
  disabled,
  onAnswer,
}: {
  data: TriviaTicketData;
  disabled: boolean;
  onAnswer: (n: number) => void;
}) {
  return (
    <div className="overflow-hidden rounded-[14px] border border-border bg-card shadow-paper-1">
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
        <span className="rounded-stamp bg-primary px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase tracking-cap text-crema-text-foreground">
          Question
        </span>
        <span className="font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground">
          {data.difficulty} · {data.interest}
        </span>
      </div>
      <div className="px-3.5 pb-3 font-display text-[18px] font-medium leading-snug text-foreground">
        {data.question}
      </div>
      {/* perforation */}
      <div className="border-t border-dashed border-border" />
      <div className="flex flex-col gap-1.5 p-2.5">
        {data.options.map((opt, i) => (
          <button
            key={i}
            type="button"
            disabled={disabled}
            onClick={() => onAnswer(i + 1)}
            data-testid={`trivia-option-${i}`}
            className="flex items-center gap-2.5 rounded-[10px] border border-border bg-background px-2.5 py-2 text-left min-h-[40px] transition-colors hover:border-primary disabled:cursor-default disabled:opacity-70 disabled:hover:border-border"
          >
            <span className="grid h-5 w-5 flex-none place-items-center rounded bg-secondary font-mono text-[11px] text-secondary-foreground">
              {i + 1}
            </span>
            <span className="flex-1 text-[14px] text-foreground">{opt}</span>
          </button>
        ))}
      </div>
      <div className="px-3.5 pb-3 text-center font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground">
        {disabled ? 'answered' : `tap an answer · or type 1–${data.options.length}`}
      </div>
    </div>
  );
}
