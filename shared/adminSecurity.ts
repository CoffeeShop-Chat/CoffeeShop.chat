export const adminIdleMinutes = 30;
export const browserRecognitionDays = 90;
export type AdminClock = { id: string; remainingMs: number; absolute: boolean };
export type SignInAlert = {
  id: string;
  username: string;
  role: string;
  device: string | null;
  signedInAt: string;
  sessionId: string;
  active: boolean;
  own: boolean;
  canReview: boolean;
  backup: boolean;
  outcome: "expected" | "concern" | null;
  reviewer: string | null;
  reviewedAt: string | null;
};
