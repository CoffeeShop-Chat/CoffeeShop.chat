import { apiRequest } from "@/lib/queryClient";

/**
 * The admin second sign-in step, client side. Server:
 * server/adminTwoStepRoutes.ts. The sign-in calls carry no CSRF token: none can
 * be issued before the sign-in is finished (the admin cookie is SameSite=Strict).
 * The panel calls go through apiRequest, which adds the admin CSRF token.
 */

export type SecondStep = "code" | "setup";

export interface SignedInAdmin {
  id: string;
  email: string;
  role: string;
  mustChangePassword: boolean;
}

export interface EnrolmentDetails {
  secret: string;
  otpauthUrl: string;
  qrSvg: string;
}

/** A refusal from the server, with what the screen needs to word it. */
export class TwoStepError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly attemptsRemaining?: number,
    readonly lockedUntil?: string,
  ) {
    super(message);
  }

  /** The half-open session is gone (10 minutes passed, or signed out): start again with the password. */
  get needsPassword(): boolean {
    return this.status === 401 && this.attemptsRemaining === undefined;
  }
}

async function signInCall<T>(path: string, body: unknown = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    });
  } catch {
    throw new TwoStepError("Network error. Please try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new TwoStepError(data.message || "Something went wrong.", res.status, data.attemptsRemaining, data.lockedUntil);
  return data as T;
}

export const verifySecondStep = (input: { code: string } | { backupCode: string }) =>
  signInCall<{ admin: SignedInAdmin; backupCodesLeft: number }>("/api/admin/auth/two-step/verify", input);

export const startSetup = () => signInCall<EnrolmentDetails>("/api/admin/auth/two-step/setup");

export const confirmSetup = (code: string) =>
  signInCall<{ admin: SignedInAdmin; backupCodes: string[] }>("/api/admin/auth/two-step/setup/confirm", { code });

export const cancelSignIn = () => signInCall<{ message: string }>("/api/admin/auth/two-step/cancel");

export async function getTwoStepStatus(): Promise<{ enabledAt: string | null; backupCodesLeft: number }> {
  const res = await fetch("/api/admin/two-step", { credentials: "include" });
  if (!res.ok) throw new Error("Could not load your security settings.");
  return res.json();
}

export async function makeNewBackupCodes(code: string): Promise<string[]> {
  const res = await apiRequest("POST", "/api/admin/two-step/backup-codes", { code });
  return (await res.json()).backupCodes;
}

export async function startMove(code: string): Promise<EnrolmentDetails> {
  const res = await apiRequest("POST", "/api/admin/two-step/move", { code });
  return res.json();
}

export async function confirmMove(code: string): Promise<void> {
  await apiRequest("POST", "/api/admin/two-step/move/confirm", { code });
}

/** The key as the canvas shows it: groups of four. */
export function groupKey(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, "$1 ");
}

/** The QR code as an image source (the page's CSP allows data: images). */
export function qrImageSource(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** The contents of the "Download .txt" file. */
export function backupCodesText(codes: string[], email: string, date = new Date()): string {
  return [
    "CoffeeShop admin — backup codes",
    `Account: ${email}`,
    `Made: ${date.toISOString().slice(0, 10)}`,
    "",
    "Each code signs you in once. Making new codes cancels these.",
    "",
    ...codes,
    "",
  ].join("\n");
}

/** Minutes left on a pause, for "Try again in N minutes". */
export function minutesUntil(iso: string | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(1, Math.ceil((new Date(iso).getTime() - now) / 60000));
}
