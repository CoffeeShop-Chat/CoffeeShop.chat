// Keep the default list explicit. Adding a capability must never grant it implicitly.
export const permissionKeys = [
  "cases",
  "evidence",
  "investigations",
  "bans",
  "deleteAccounts",
  "support",
  "settings",
  "trivia",
] as const;
export type Permission = (typeof permissionKeys)[number];
export const defaultModeratorPermissions: readonly Permission[] = [
  "cases",
  "evidence",
  "investigations",
  "bans",
  "support",
  "trivia",
];
export const permissionInfo: Record<
  Permission,
  { name: string; detail: string; requires?: Permission }
> = {
  cases: {
    name: "Case review",
    detail:
      "Handle reports, warnings, contact restrictions, emergency holds and post removal.",
  },
  evidence: {
    name: "Private evidence",
    detail:
      "Open conversation snapshots, compare exchanges and perform quality reviews.",
    requires: "cases",
  },
  investigations: {
    name: "Account investigations",
    detail: "Look up accounts, risk timelines and shared networks.",
  },
  bans: {
    name: "Bans and appeals",
    detail:
      "Suspend, ban, lift bans, handle appeals and review batches. Approval rules still apply.",
    requires: "investigations",
  },
  deleteAccounts: {
    name: "Account deletion",
    detail: "Permanently delete non-staff accounts and associated data.",
    requires: "investigations",
  },
  support: {
    name: "Support",
    detail: "Review bugs, feature requests and help content.",
  },
  settings: {
    name: "Server management",
    detail:
      "Manage invitations, joining policy, server identity, Pro status and avatar maintenance.",
  },
  trivia: {
    name: "Trivia management",
    detail: "Review and edit trivia questions and view statistics.",
  },
};
export function effectivePermissions(
  role: string,
  permissions: readonly string[] | null | undefined,
  temporary: readonly string[] = []
): Permission[] {
  if (role === "super_admin") return [...permissionKeys];
  if (role !== "moderator") return [];
  const grants = [
    ...(permissions ?? defaultModeratorPermissions),
    ...temporary,
  ];
  return permissionKeys.filter(
    (p) =>
      grants.includes(p) &&
      (!permissionInfo[p].requires ||
        grants.includes(permissionInfo[p].requires!))
  );
}
export const reviewNoticeDays = 14;
export type ReviewState = "current" | "due" | "overdue";
export const maxTemporaryHours = 720;
export type TemporaryTool = { permission: Permission; expiresAt: string };
export type TemporaryGrant = TemporaryTool & {
  id: string;
  grantedBy: string | null;
  grantedAt: string;
};
export type AccessRow = {
  temporary: TemporaryGrant[];
  mayGrantTemporary: boolean;
  temporaryLimit: string;
  dueAt: string;
  reviewState: ReviewState;
  reviewedAt: string | null;
  reviewer: string | null;
  recentActivity: Partial<Record<Permission, string>>;
  id: string;
  username: string;
  permissions: Permission[];
  revision: string | null;
  enrolled: boolean;
  suspendedAt: string | null;
  lastLogin: string | null;
  changedAt: string | null;
  changedBy: string | null;
};

export const sensitivePermissions: readonly Permission[] = [
  "deleteAccounts",
  "settings",
];
export function needsApproval(added: readonly Permission[]) {
  return added.some((p) => sensitivePermissions.includes(p));
}

export type AccessRequest = {
  id: string;
  username: string;
  requester: string | null;
  own: boolean;
  expiringSoon: boolean;
  unread: boolean;
  previous: Permission[];
  permissions: Permission[];
  hours: number | null;
  grantUntil: string | null;
  reason: string;
  requestedAt: string;
  expiresAt: string;
  state:
    | "pending"
    | "approved"
    | "rejected"
    | "withdrawn"
    | "expired"
    | "stale";
  reviewer: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
};

export type AccessAlertCounts = {
  total: number;
  reviewable: number;
  soon: number;
  unread: number;
  mailEnabled: boolean;
};
