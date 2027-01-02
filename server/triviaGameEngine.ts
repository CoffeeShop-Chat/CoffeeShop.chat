import { storage } from './storage';
import type { TriviaGameSession, TriviaQuestion } from '@shared/schema';

export class TriviaGameEngine {
  /**
   * Determine next difficulty based on current difficulty and whether answer was correct
   * Rules:
   * - Easy + Correct → Medium
   * - Medium + Correct → Hard
   * - Hard + Correct → Hard (stays at hard)
   * - Medium + Incorrect → Easy
   * - Hard + Incorrect → Easy
   * - Easy + Incorrect → Easy (stays at easy)
   */
  static getNextDifficulty(currentDifficulty: string, isCorrect: boolean): string {
    if (currentDifficulty === 'easy') {
      return isCorrect ? 'medium' : 'easy';
    } else if (currentDifficulty === 'medium') {
      return isCorrect ? 'hard' : 'easy';
    } else { // hard
      return isCorrect ? 'hard' : 'easy';
    }
  }

  /**
   * Get points for a given difficulty level
   */
  static getPoints(difficulty: string): number {
    const pointsMap: Record<string, number> = {
      easy: 10,
      medium: 20,
      hard: 30
    };
    return pointsMap[difficulty] || 10;
  }

  /**
   * Process a user's answer to a trivia question
   * Updates session state and returns feedback
   */
  static async processAnswer(
    sessionId: string,
    userAnswer: string
  ): Promise<{
    isCorrect: boolean;
    newDifficulty: string;
    newScore: number;
    correctAnswer: string;
    points: number;
  }> {
    const session = await storage.getGameSession(sessionId);
    if (!session || !session.currentQuestionId) {
      throw new Error('Invalid session or no active question');
    }

    const question = await storage.getTriviaQuestion(session.currentQuestionId);
    if (!question) {
      throw new Error('Question not found');
    }

    // Check if answer is correct (case-insensitive, trimmed comparison)
    const isCorrect = userAnswer.toLowerCase().trim() ===
                      question.correctAnswer.toLowerCase().trim();

    // Record the answer
    await storage.recordAnswer(
      sessionId,
      question.id,
      userAnswer,
      isCorrect,
      session.currentDifficulty
    );

    // Calculate points
    const points = isCorrect ? this.getPoints(session.currentDifficulty) : 0;

    // Update session stats
    const newDifficulty = this.getNextDifficulty(session.currentDifficulty, isCorrect);
    const newScore = (session.score ?? 0) + points;
    const newStreak = isCorrect ? (session.correctStreak ?? 0) + 1 : 0;

    await storage.updateGameSession(sessionId, {
      currentDifficulty: newDifficulty,
      score: newScore,
      correctStreak: newStreak,
      totalQuestionsAnswered: (session.totalQuestionsAnswered ?? 0) + 1,
      lastActivityAt: new Date()
    });

    return {
      isCorrect,
      newDifficulty,
      newScore,
      correctAnswer: question.correctAnswer,
      points
    };
  }

  /**
   * Get next question based on user interests and current difficulty
   * Returns a formatted question ready for display
   */
  static async getNextQuestion(
    userId: string,
    session: TriviaGameSession
  ): Promise<TriviaQuestion> {
    const userInterests = await storage.getUserInterests(userId);

    if (userInterests.length === 0) {
      throw new Error('User has no interests set');
    }

    // Determine which interests to use for question selection
    // If activeInterests is set on the session, use that; otherwise use all user interests
    let interestsToUse: string[] = userInterests;
    if (session.activeInterests && session.activeInterests.length > 0) {
      // Use only the filtered interests
      interestsToUse = session.activeInterests.filter(i => userInterests.includes(i));

      if (interestsToUse.length === 0) {
        throw new Error('None of the filtered interests are in your user interests');
      }
    }

    // Pick random interest from the available interests
    const interest = interestsToUse[Math.floor(Math.random() * interestsToUse.length)];

    console.log(`[TriviaGameEngine] Selected interest: ${interest} from ${interestsToUse.join(', ')}`);
    console.log(`[TriviaGameEngine] Requesting difficulty: ${session.currentDifficulty}`);

    // Get random question for that interest and difficulty
    // Fallback logic: try requested difficulty, then try other difficulties if needed
    let question = await storage.getRandomQuestion(interest, session.currentDifficulty, userId);
    let actualDifficulty = session.currentDifficulty;

    // If no question found at current difficulty, try fallback with all difficulty levels
    if (!question) {
      const difficultiesInOrder = ['easy', 'medium', 'hard'];
      const currentIndex = difficultiesInOrder.indexOf(session.currentDifficulty);
      
      // Try other difficulties starting from easy, then medium, then hard
      for (const difficulty of difficultiesInOrder) {
        if (difficulty !== session.currentDifficulty) {
          console.log(`[TriviaGameEngine] No questions at ${session.currentDifficulty}, trying ${difficulty}...`);
          question = await storage.getRandomQuestion(interest, difficulty, userId);
          if (question) {
            actualDifficulty = difficulty;
            break;
          }
        }
      }
    }

    // If still no question found, try fallback to other user interests
    if (!question) {
      console.error(`[TriviaGameEngine] No questions found for interest: ${interest}`);
      console.error(`[TriviaGameEngine] Tried difficulties: easy, medium, hard`);
      console.error(`[TriviaGameEngine] User interests:`, userInterests);

      // Try to find any available interest as fallback
      let fallbackInterest: string | null = null;
      for (const altInterest of interestsToUse.filter(i => i !== interest)) {
        const fallbackQuestion = await storage.getRandomQuestion(altInterest, 'easy', userId);
        if (fallbackQuestion) {
          console.log(`[TriviaGameEngine] Using fallback interest: ${altInterest}`);
          question = fallbackQuestion;
          actualDifficulty = 'easy';
          fallbackInterest = altInterest;
          break;
        }
      }

      if (!question) {
        console.error(`[TriviaGameEngine] CRITICAL: No questions available for ANY user interest`);
        console.error(`[TriviaGameEngine] Interests tried:`, interestsToUse);
        throw new Error(
          `Sorry, I don't have any trivia questions available right now. ` +
          `The game administrator has been notified. Please try again later!`
        );
      }
    }

    // Update session with current question and actual difficulty used
    await storage.updateGameSession(session.id, {
      currentQuestionId: question.id,
      currentDifficulty: actualDifficulty
    });

    await storage.recordQuestionSeen(userId, question.id);
    return question;
  }

  /**
   * Format question for display - shuffles answers
   */
  static formatQuestion(question: TriviaQuestion): {
    question: string;
    answers: string[];
    difficulty: string;
    interest: string;
  } {
    const allAnswers = [question.correctAnswer, ...question.wrongAnswers];

    // Shuffle answers using Fisher-Yates algorithm
    const shuffled = [...allAnswers];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    return {
      question: question.question,
      answers: shuffled,
      difficulty: question.difficulty,
      interest: question.interest
    };
  }

  /**
   * Parse user's answer - accepts either number (1-4) or text
   * Returns the actual answer text
   */
  static parseAnswer(userMessage: string, formattedAnswers: string[]): string | null {
    const trimmed = userMessage.trim();
    const digits = trimmed.replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09E6));

    // A number on its own ("2", "2.", "2)") names the option in that place.
    // Only on its own: "2 Fast 2 Furious" used to count as option 2.
    const place = /^(\d)[.)।]?$/.exec(digits);
    const named = place && formattedAnswers[Number(place[1]) - 1];
    if (named) return named;

    const typed = new Set([trimmed.toLowerCase(), digits.toLowerCase()]);
    return formattedAnswers.find(answer => typed.has(answer.toLowerCase().trim())) ?? null;
  }

  /**
   * Reply to a message that is none of the offered answers, followed by the
   * same question in the same order. Asking again is what makes its buttons
   * work again in the web page and in every installed app: they lock a
   * question as soon as anything but a command is sent after it.
   */
  static notAnAnswer(question: TriviaQuestion, answers: string[]): string[] {
    return [
      `That is not one of the answers, so it does not count. Type a number from 1 to ${answers.length}, or the full answer. Type "skip" for another question.`,
      this.formatQuestionMessage({
        question: question.question, answers, difficulty: question.difficulty, interest: question.interest,
      }),
    ];
  }

  /**
   * Format question message for bot to send
   */
  static formatQuestionMessage(formatted: {
    question: string;
    answers: string[];
    difficulty: string;
    interest: string;
  }): string {
    const answersList = formatted.answers
      .map((answer, index) => `${index + 1}. ${answer}`)
      .join('\n');

    const article = /^[aeiou]/i.test(formatted.difficulty) ? 'an' : 'a';
    return `Here's ${article} ${formatted.difficulty} question about ${formatted.interest}:\n\n${formatted.question}\n\n${answersList}\n\nType the number (1-4) of your answer!`;
  }

  /**
   * Format feedback message after user answers
   */
  static formatFeedback(result: {
    isCorrect: boolean;
    newDifficulty: string;
    newScore: number;
    correctAnswer: string;
    points: number;
  }, previousDifficulty: string): string {
    let feedback = result.isCorrect
      ? `Correct! +${result.points} points. Score: ${result.newScore}`
      : `Incorrect. The answer was: ${result.correctAnswer}. Score: ${result.newScore}`;

    // Add difficulty transition message
    if (result.newDifficulty !== previousDifficulty) {
      feedback += `\n\nMoving to ${result.newDifficulty} difficulty!`;
    }

    return feedback;
  }
}
