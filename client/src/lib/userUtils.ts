/**
 * Utility function to format user display values
 * Converts "Prefer not to say" to "Unknown" for display
 */
export function formatUserDisplayValue(value: string | null | undefined): string {
  if (!value || value === "Prefer not to say") {
    return "Unknown";
  }
  return value;
}

/**
 * Format age range for display
 */
export function formatAgeRange(ageRange: string | null | undefined): string {
  return formatUserDisplayValue(ageRange);
}

/**
 * Format gender for display
 */
export function formatGender(gender: string | null | undefined): string {
  return formatUserDisplayValue(gender);
}
/**
 * The Active-tab card's detail line: age range, gender and interest match,
 * each only when known. Returns null when there is nothing to show, so the
 * card never reads "Unknown · Unknown · 0% match" (walkthrough, 2026-12-17).
 */
export function discoveryMeta(u: {
  ageRange?: string | null;
  gender?: string | null;
  matchPercentage?: number | null;
}): string | null {
  const known = (v: string | null | undefined) => !!v && v !== "Prefer not to say";
  const parts: string[] = [];
  if (known(u.ageRange)) parts.push(u.ageRange as string);
  if (known(u.gender)) parts.push(u.gender as string);
  if (typeof u.matchPercentage === "number" && u.matchPercentage > 0) parts.push(`${u.matchPercentage}% match`);
  return parts.length ? parts.join(" · ") : null;
}
