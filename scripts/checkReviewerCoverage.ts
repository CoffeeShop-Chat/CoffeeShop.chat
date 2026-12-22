// Read-only preflight for staff changes outside the admin panel.
import { pool } from "../server/db";
import { reviewerImpact } from "../server/reviewerReadiness";

async function main() {
  const [flag, value, extra] = process.argv.slice(2);
  const email = value?.trim().toLowerCase();
  if (flag !== "--email" || !email || extra || !email.includes("@")) {
    console.error(
      "Usage: npx tsx scripts/checkReviewerCoverage.ts --email <admin email>"
    );
    process.exitCode = 1;
    return;
  }
  const result = await reviewerImpact(email);
  if (!result) {
    console.error("Admin account not found.");
    process.exitCode = 1;
    return;
  }
  if (!result.eligible) {
    console.log("This account is already ineligible for independent review.");
    return;
  }
  console.log(
    "Eligible super admins remaining after removal:",
    result.remaining
  );
  console.log("Open high-risk tasks owned by this account:", result.owned);
  console.log("Pending reviews that would become blocked:", result.solePending);
  console.log(
    "Unsubmitted tasks losing their only reviewer:",
    result.soleUpcoming
  );
  if (result.remaining < 2 || result.solePending || result.soleUpcoming)
    console.warn(
      "Coverage warning. Arrange another active super admin with two-step sign-in. Emergency action can still proceed."
    );
  else if (result.remaining === 2)
    console.warn(
      "New tasks would have one independent reviewer and no backup."
    );
}

main()
  .catch(() => {
    console.error(
      "Unable to check coverage. Check reviewer readiness in the admin panel."
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
