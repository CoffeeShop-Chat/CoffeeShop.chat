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