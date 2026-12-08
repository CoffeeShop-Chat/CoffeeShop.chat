// Server identity ("about this server") — the admin form's text handling.
// Pure; unit-tested in tests/unit/clientServerIdentity.test.ts.
//
// Types only from @shared/schema: a value import would drag Drizzle into the
// browser bundle, so the length limits are repeated here.
import type { ServerIdentity } from "@shared/schema";

export const IDENTITY_MAX = { name: 60, operatorName: 80, operatorContact: 200 } as const;

/** Form state is plain text; empty means "not set". */
export type ServerIdentityForm = { name: string; operatorName: string; operatorContact: string };

export const toServerIdentityForm = (identity: ServerIdentity): ServerIdentityForm => ({
  name: identity.name ?? "",
  operatorName: identity.operatorName ?? "",
  operatorContact: identity.operatorContact ?? "",
});

const FIELDS = ["name", "operatorName", "operatorContact"] as const;
const LABELS: Record<(typeof FIELDS)[number], string> = {
  name: "The server name",
  operatorName: "The operator name",
  operatorContact: "The contact",
};

const clean = (text: string): string | null => text.trim() || null;

/** The request body for PUT /api/admin/server-identity, or a message naming what is wrong. */
export function buildServerIdentity(
  form: ServerIdentityForm,
): { ok: true; identity: ServerIdentity } | { ok: false; message: string } {
  const identity: ServerIdentity = {
    name: clean(form.name),
    operatorName: clean(form.operatorName),
    operatorContact: clean(form.operatorContact),
  };
  for (const field of FIELDS) {
    if ((identity[field]?.length ?? 0) > IDENTITY_MAX[field]) {
      return { ok: false, message: `${LABELS[field]} can be at most ${IDENTITY_MAX[field]} characters.` };
    }
  }
  return { ok: true, identity };
}

/** Turns an apiRequest failure ("<status>: <message>") into what the admin should read. */
export function describeIdentitySaveError(errorMessage: string | undefined): string {
  const m = errorMessage ?? "";
  if (m.startsWith("400")) return "The server did not accept these details. Check the lengths and try again.";
  // apiRequest rewrites a 401 to "Session expired…" and a CSRF 403 to "…session may have expired…".
  if (m.startsWith("401") || m.startsWith("403") || /session (may have )?expired/i.test(m)) {
    return "Your admin session has expired. Reload the page, sign in again and retry.";
  }
  if (m.startsWith("429")) return "Too many changes in a short time. Wait a minute and try again.";
  return "Could not save the server details. Check your connection and try again.";
}
