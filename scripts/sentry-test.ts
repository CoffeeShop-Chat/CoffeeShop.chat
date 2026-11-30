// Sends one test event to Sentry, then flushes. Run: npx tsx scripts/sentry-test.ts
import "../server/instrument";
import * as Sentry from "@sentry/node";

if (!process.env.SENTRY_DSN) {
  console.error("SENTRY_DSN not set in .env — cannot send a test event.");
  process.exit(1);
}

const eventId = Sentry.captureException(
  new Error("GeoWhisper Sentry verification test (safe to ignore)"),
);
console.log("Captured test event:", eventId);

await Sentry.flush(5000);
console.log("Flushed to Sentry. Check your dashboard's Issues for the test error.");
process.exit(0);
