import {activeTriviaIndex, parseTriviaQuestion} from './triviaTicket';

// The exact format TriviaBot emits (server/triviaGameEngine.ts#formatQuestionMessage).
const SAMPLE = `Here's an easy question about Technology:

What company makes the iPhone?

1. Google
2. Samsung
3. Microsoft
4. Apple

Type the number (1-4) of your answer!`;

describe('parseTriviaQuestion', () => {
  it('parses a well-formed TriviaBot question', () => {
    const r = parseTriviaQuestion(SAMPLE);
    expect(r).not.toBeNull();
    expect(r!.difficulty).toBe('easy');
    expect(r!.interest).toBe('Technology');
    expect(r!.question).toBe('What company makes the iPhone?');
    expect(r!.options).toEqual(['Google', 'Samsung', 'Microsoft', 'Apple']);
  });

  it('returns null for a plain chat message', () => {
    expect(parseTriviaQuestion("hey, how's it going?")).toBeNull();
  });

  it("returns null for a user's numeric answer (own/echo string)", () => {
    expect(parseTriviaQuestion('3')).toBeNull();
  });

  it('returns null when there are fewer than two options', () => {
    expect(
      parseTriviaQuestion(
        "Here's a hard question about Music:\n\nName a note.\n\n1. C",
      ),
    ).toBeNull();
  });

  it('returns null for null/empty content', () => {
    expect(parseTriviaQuestion(null)).toBeNull();
    expect(parseTriviaQuestion(undefined)).toBeNull();
    expect(parseTriviaQuestion('')).toBeNull();
  });

  it("handles the 'an' article, lowercases difficulty, trims interest", () => {
    const r = parseTriviaQuestion(
      "Here's an Easy question about  Food  :\n\nPick one.\n\n1. A\n2. B",
    );
    expect(r).not.toBeNull();
    expect(r!.difficulty).toBe('easy');
    expect(r!.interest).toBe('Food');
    expect(r!.options).toEqual(['A', 'B']);
  });
});

describe('activeTriviaIndex', () => {
  const bot = (content: string) => ({senderId: 'bot', content});
  const me = (content: string) => ({senderId: 'player', content});

  // "score" in the middle of a question greyed it out and called it answered.
  it('keeps a question open after commands that do not answer it', () => {
    const thread = [bot(SAMPLE)];
    for (const command of ['help', '?', 'score', 'Stats', 'interests', 'set science', 'play', 'play science', 'start', 'yes']) {
      thread.push(me(command), bot('A reply'));
      expect(activeTriviaIndex(thread, 'bot')).toBe(0);
    }
  });

  it('closes it on an answer, skip, stop or restart, and moves to the next question', () => {
    for (const answer of ['4', 'Apple', 'skip', 'stop', 'restart']) {
      expect(activeTriviaIndex([bot(SAMPLE), me(answer)], 'bot')).toBe(-1);
    }
    expect(activeTriviaIndex([bot(SAMPLE), me('4'), bot('Correct!'), bot(SAMPLE)], 'bot')).toBe(3);
  });

  it('finds nothing in a chat without questions', () => {
    expect(activeTriviaIndex([], 'bot')).toBe(-1);
    expect(activeTriviaIndex([bot('Welcome!')], 'bot')).toBe(-1);
  });
});
