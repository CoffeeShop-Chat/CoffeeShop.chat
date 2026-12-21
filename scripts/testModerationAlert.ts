import "dotenv/config";
import { moderationMailStatus, reviewerEmergencyContact, sendModerationEmail } from "../server/emailService";

// Deliberately separate from the worker. A test must never claim a real case.
const status = moderationMailStatus();
console.table({ ...status, reviewerEmergency: reviewerEmergencyContact().status });
const args = process.argv.slice(2);
if (args.length === 0) {
  console.log("Configuration check only. No email sent.");
} else if (args.length !== 1 || args[0] !== "--send" || !status.enabled) {
  console.error("A single --send argument and complete mail settings are required for delivery.");
  process.exitCode = 1;
} else {
  try {
    await sendModerationEmail("[TEST] Urgent safety reports need review",
      "Synthetic test with 2 example urgent cases. No action is required.");
    console.log("The provider accepted the test. Check the monitored inbox for delivery.");
  } catch {
    console.error("The provider did not confirm the test. Check sender and provider settings.");
    process.exitCode = 1;
  }
}
