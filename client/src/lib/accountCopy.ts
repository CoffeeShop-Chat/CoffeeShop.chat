// Account-settings decisions and wording (Profile → Settings), kept pure so
// they are unit-tested (tests/unit/accountCopy.test.ts).

export type SignOutRisk = "anonymous" | "unverified" | "none";

/**
 * Whether signing out would lock the person out of this account for good.
 * An anonymous account lives only in this browser's session: with no email
 * linked, signing out is the same as losing it.
 */
export function signOutRisk(email: { hasEmail?: boolean; emailVerified?: boolean } | undefined): SignOutRisk {
  if (!email?.hasEmail) return "anonymous";
  if (!email.emailVerified) return "unverified";
  return "none";
}

/**
 * The Browser Notifications row. Alerts after the tab is closed need web push,
 * which is configured per server at build time; without it only an open tab
 * can notify, so never promise more.
 */
export function notificationDescription(opts: {
  supported: boolean;
  permission: NotificationPermission;
  pushConfigured: boolean;
}): string {
  if (!opts.supported) return "Not supported in your browser";
  if (opts.permission === "denied") return "Permission denied - enable in browser settings";
  if (opts.permission !== "granted") return "Request permission to show notifications";
  return opts.pushConfigured
    ? "Notify me of new messages, even when this tab is closed"
    : "Notify me of new messages while CoffeeShop is open in a tab";
}

export function notificationsEnabledMessage(pushConfigured: boolean): string {
  return pushConfigured
    ? "You'll be notified of new messages, even when this tab is closed."
    : "You'll be notified of new messages while CoffeeShop is open in a tab.";
}

/** File name for "Export my data": coffeeshop-data-<username>-<YYYY-MM-DD>.json */
export function exportFileName(username: string, now: Date = new Date()): string {
  const safe = username.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "account";
  return `coffeeshop-data-${safe}-${now.toISOString().slice(0, 10)}.json`;
}
