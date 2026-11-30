-- Add bot_users table to track which users are bots
CREATE TABLE "bot_users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
  "bot_type" varchar(50) NOT NULL,
  "is_active" boolean DEFAULT true,
  "created_at" timestamp DEFAULT now()
);

CREATE INDEX "bot_users_bot_type_active_idx" ON "bot_users" ("bot_type", "is_active");

-- Add trivia_questions table for storing trivia questions
CREATE TABLE "trivia_questions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "interest" varchar(50) NOT NULL,
  "difficulty" varchar(10) NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  "question" text NOT NULL,
  "correct_answer" text NOT NULL,
  "wrong_answers" jsonb NOT NULL,
  "is_active" boolean DEFAULT true,
  "created_at" timestamp DEFAULT now()
);

CREATE INDEX "trivia_questions_interest_difficulty_idx" ON "trivia_questions" ("interest", "difficulty", "is_active");

-- Add trivia_game_sessions table to track active and completed games
CREATE TABLE "trivia_game_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "current_difficulty" varchar(10) NOT NULL DEFAULT 'easy' CHECK (current_difficulty IN ('easy', 'medium', 'hard')),
  "current_question_id" uuid REFERENCES "trivia_questions"("id"),
  "score" integer DEFAULT 0,
  "correct_streak" integer DEFAULT 0,
  "total_questions_answered" integer DEFAULT 0,
  "status" varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'completed')),
  "started_at" timestamp DEFAULT now(),
  "last_activity_at" timestamp DEFAULT now(),
  "completed_at" timestamp
);

CREATE INDEX "trivia_game_sessions_user_status_idx" ON "trivia_game_sessions" ("user_id", "status");
CREATE INDEX "trivia_game_sessions_last_activity_idx" ON "trivia_game_sessions" ("last_activity_at");

-- Add trivia_answers table to record each answer
CREATE TABLE "trivia_answers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "trivia_game_sessions"("id") ON DELETE CASCADE,
  "question_id" uuid NOT NULL REFERENCES "trivia_questions"("id"),
  "user_answer" text NOT NULL,
  "is_correct" boolean NOT NULL,
  "difficulty_at_time" varchar(10) NOT NULL,
  "answered_at" timestamp DEFAULT now()
);

CREATE INDEX "trivia_answers_session_idx" ON "trivia_answers" ("session_id");
