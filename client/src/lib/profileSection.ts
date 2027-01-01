// "Change" on the feed opens the Profile tab, whose location settings are far
// below the top: they used to be off screen (found 2027-01-01). The link leaves
// a note for the tab it opens, which brings that part into view.
const KEY = "profile-section";

export function openLocationSettings(): void {
  sessionStorage.setItem(KEY, "location");
}

/** True once after openLocationSettings(). */
export function takeLocationRequest(): boolean {
  const asked = sessionStorage.getItem(KEY) === "location";
  if (asked) sessionStorage.removeItem(KEY);
  return asked;
}
