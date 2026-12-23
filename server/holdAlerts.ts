import type { HoldChange, HoldName, HoldNotifier } from "./admission";
import { moderationMailStatus, sendModerationEmail } from "./emailService";

const subjects: Record<HoldName, Record<HoldChange, string>> = {
  slow: { held: "Sign-ups paused: server slow", released: "Sign-ups reopened: server recovered" },
  review: { held: "Sign-ups paused: reports waiting", released: "Sign-ups reopened: review queue clear" },
};

export function holdSubject(name: HoldName, change: HoldChange): string {
  return subjects[name][change];
}

type Mailer = (subject: string, body: string) => Promise<void>;

// One message when a hold starts and one when it ends, to the moderation
// inbox. Counts only. The hold never waits for, or depends on, the send.
export function holdNotifier(
  deliver: Mailer = sendModerationEmail,
  enabled: () => boolean = () => moderationMailStatus().enabled,
): HoldNotifier {
  return (name, change, detail) => {
    if (!enabled()) return;
    deliver(holdSubject(name, change), detail)
      .catch(() => console.error("[capacity] Hold alert failed"));
  };
}
