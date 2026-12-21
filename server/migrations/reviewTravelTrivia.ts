import { and, eq, ilike } from "drizzle-orm";
import { appMigrations, triviaQuestions } from "@shared/schema";
import { db } from "../db";

// No language category exists. Return these to the review queue once, leaving
// rejected rows and subsequent editorial decisions alone.
export async function reviewTravelTrivia() {
  return db.transaction(async tx => {
    const inserted = await tx.insert(appMigrations).values({ name: "review-travel-alphabet-v1" })
      .onConflictDoNothing().returning();
    if (!inserted.length) return 0;
    const moved = await tx.update(triviaQuestions).set({ status: "pending_review" })
      .where(and(eq(triviaQuestions.interest, "Travel"), eq(triviaQuestions.isActive, true),
        eq(triviaQuestions.status, "published"), ilike(triviaQuestions.question, "%Greek alphabet%")))
      .returning({ id: triviaQuestions.id });
    return moved.length;
  });
}
