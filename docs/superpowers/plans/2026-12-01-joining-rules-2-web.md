# Joining Rules — Plan 2 of 3: Web (Admin Tab + Sign-up)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a server owner set the joining rule in the web admin panel, and make the web sign-up honour it (code, nearby, or either).

**Architecture:** All rule-dependent text and parsing lives in one pure module, `client/src/lib/joinPolicy.ts`, which is unit-tested. Components stay thin: `NearbyCard` does the location check, `JoinGate` picks which cards to show, and the existing landing page, home page and onboarding flow carry a `JoinPass` (a code and/or proof coordinates) instead of a bare invite code.

**Tech Stack:** React 18, Vite, wouter, shadcn/ui, TanStack Query, Vitest (pure modules only — the repo has no component-test setup; `vitest.config.ts` includes `tests/**/*.test.ts` and has no DOM environment).

**Spec:** `docs/superpowers/specs/2026-12-01-joining-rules-design.md` §4, §6
**Requires:** Plan 1 (`2026-12-01-joining-rules-1-server.md`) merged — its endpoints are consumed here.
**Screens:** canvas artboards C (web sign-up) and D (admin Joining tab): https://claude.ai/artifact/7WGrk4CqkADvayW1VPLY6k

## Global Constraints

- Rule values, verbatim: `open`, `code`, `nearby`, `nearby_or_code`.
- Radius bounds: `200`..`100000` metres, integer. Venue name: 1–60 characters.
- Radius display: metres below 1 km (`500 m`), kilometres with one decimal from 1 km (`1.0 km`, `2.5 km`).
- **Fail closed:** if the rule cannot be loaded, behave as `code`.
- The client must not import **values** from `@shared/schema` (it would pull Drizzle into the browser bundle). Import **types** only (`import type`).
- No new visual language: reuse the classes already used by `InviteCard.tsx` and the shadcn components in `client/src/components/ui/`. No hard-coded colours.
- Engineering does not invent visuals beyond the approved canvas artboards C and D.
- `PUT /api/admin/join-policy` replaces the whole stored rule, so the admin form always sends the venue fields it holds, even when the selected rule does not use them (`buildPolicy` does this).
- Decisions made after the server review (2026-12-01): the venue warning must say the position can be worked out and must never be a private address; a stored rule the server cannot read is treated as `code`.
- Branch: `feat/joining-rules-web` from `main` (after Plan 1 is merged). Commit after every task. Do not push or open a PR unless the founder asks.

## File Structure

| File | Responsibility |
|---|---|
| `client/src/lib/joinPolicy.ts` (create) | types, fail-closed parsing, radius formatting, every user-facing string, API calls, browser geolocation wrapper |
| `client/src/components/onboarding/NearbyCard.tsx` (create) | the "I'm here" card: position → `/api/join/check` → pass or message |
| `client/src/components/onboarding/JoinGate.tsx` (create) | which of NearbyCard / InviteCard to show for a rule |
| `client/src/components/onboarding/InviteStep.tsx` (modify) | fallback full-page gate; takes a policy |
| `client/src/components/onboarding/LandingPage.tsx` (modify) | primary gate; carries a `JoinPass` |
| `client/src/components/onboarding/OnboardingFlow.tsx` (modify) | passes the `JoinPass` through to account creation |
| `client/src/pages/home.tsx` (modify) | holds the `JoinPass`, sends it, recovers from a refusal |
| `client/src/components/admin/JoiningSettings.tsx` (create) | admin Joining tab |
| `client/src/pages/admin.tsx` (modify) | registers the tab |
| `client/src/components/admin/UserManagement.tsx` (modify) | shows how an account joined |
| `tests/unit/clientJoinPolicy.test.ts` (create) | the pure module |

---

### Task 1: `client/src/lib/joinPolicy.ts`

**Files:**
- Create: `client/src/lib/joinPolicy.ts`
- Test: `tests/unit/clientJoinPolicy.test.ts`

**Interfaces:**
- Consumes (HTTP, from Plan 1): `GET /api/join/policy` → `{ rule, venueName, radiusMeters }`; `POST /api/join/check` `{ latitude, longitude }` → `{ nearby }`.
- Produces:
  - `type JoinPass = { inviteCode?: string; joinLatitude?: number; joinLongitude?: number }`
  - `FAIL_CLOSED_POLICY: PublicJoinPolicy`
  - `parsePublicJoinPolicy(data: unknown): PublicJoinPolicy`
  - `fetchJoinPolicy(): Promise<PublicJoinPolicy>` (never rejects)
  - `usesLocation(rule)`, `usesCode(rule)`, `hasJoinPass(pass: JoinPass | null | undefined): boolean`
  - `formatRadius(meters: number): string`
  - `joinIntro(policy)`, `nearbyHelp(policy)`, `tooFarMessage(policy)`
  - `type JoinLocationProblem = 'denied' | 'unavailable' | 'rate_limited' | 'network'`
  - `class JoinLocationError extends Error { problem: JoinLocationProblem }`
  - `locationProblemMessage(problem, policy): string`
  - `getBrowserPosition(): Promise<{ latitude: number; longitude: number }>` (rejects with `JoinLocationError`)
  - `checkNearby(latitude, longitude): Promise<boolean>` (rejects with `JoinLocationError`)
  - `isJoinRefused(errorMessage: string | undefined): boolean`

- [ ] **Step 1: Create the branch**

```bash
git checkout main && git pull --ff-only origin main && git checkout -b feat/joining-rules-web
```

- [ ] **Step 2: Write the failing tests**

Create `tests/unit/clientJoinPolicy.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import {
  FAIL_CLOSED_POLICY,
  parsePublicJoinPolicy,
  usesLocation,
  usesCode,
  hasJoinPass,
  formatRadius,
  joinIntro,
  nearbyHelp,
  tooFarMessage,
  locationProblemMessage,
  isJoinRefused,
} from "@/lib/joinPolicy";

const cafe = (rule: "nearby" | "nearby_or_code") => ({ rule, venueName: "Riverside Café", radiusMeters: 500 });

describe("parsePublicJoinPolicy", () => {
  it("passes a well-formed policy through", () => {
    expect(parsePublicJoinPolicy({ rule: "nearby", venueName: "Riverside Café", radiusMeters: 500, extra: 1 }))
      .toEqual({ rule: "nearby", venueName: "Riverside Café", radiusMeters: 500 });
    expect(parsePublicJoinPolicy({ rule: "open", venueName: null, radiusMeters: null }).rule).toBe("open");
  });
  it("fails closed to 'code' on anything unexpected", () => {
    for (const bad of [null, undefined, "open", {}, { rule: "both" }, { rule: 1 }]) {
      expect(parsePublicJoinPolicy(bad)).toEqual(FAIL_CLOSED_POLICY);
    }
    expect(FAIL_CLOSED_POLICY.rule).toBe("code");
  });
  it("fails closed when a nearby rule arrives without its venue", () => {
    expect(parsePublicJoinPolicy({ rule: "nearby", venueName: null, radiusMeters: null })).toEqual(FAIL_CLOSED_POLICY);
    expect(parsePublicJoinPolicy({ rule: "nearby_or_code", venueName: "X", radiusMeters: "500" })).toEqual(FAIL_CLOSED_POLICY);
  });
});

describe("rule helpers", () => {
  it("classify rules", () => {
    expect((["open", "code", "nearby", "nearby_or_code"] as const).filter(usesLocation)).toEqual(["nearby", "nearby_or_code"]);
    expect((["open", "code", "nearby", "nearby_or_code"] as const).filter(usesCode)).toEqual(["code", "nearby_or_code"]);
  });
  it("hasJoinPass needs a code or BOTH coordinates", () => {
    expect(hasJoinPass(null)).toBe(false);
    expect(hasJoinPass({})).toBe(false);
    expect(hasJoinPass({ inviteCode: "" })).toBe(false);
    expect(hasJoinPass({ inviteCode: "ABCD1234" })).toBe(true);
    expect(hasJoinPass({ joinLatitude: 23.8 })).toBe(false);
    expect(hasJoinPass({ joinLatitude: 0, joinLongitude: 0 })).toBe(true);
  });
});

describe("formatRadius", () => {
  it("uses metres below 1 km and one-decimal kilometres from 1 km", () => {
    expect(formatRadius(200)).toBe("200 m");
    expect(formatRadius(999)).toBe("999 m");
    expect(formatRadius(1000)).toBe("1.0 km");
    expect(formatRadius(2500)).toBe("2.5 km");
    expect(formatRadius(100000)).toBe("100.0 km");
  });
});

describe("copy", () => {
  it("joinIntro per rule", () => {
    expect(joinIntro({ rule: "code", venueName: null, radiusMeters: null }))
      .toBe("CoffeeShop is invite-only during the beta. Enter the code you were given to continue.");
    expect(joinIntro(cafe("nearby")))
      .toBe("This server is for people at Riverside Café. If you are there now, you can join straight away.");
    expect(joinIntro(cafe("nearby_or_code")))
      .toBe("This server is for people at Riverside Café. If you are there now, you can join straight away. Otherwise you need an invitation code.");
  });
  it("nearbyHelp names the distance and the venue", () => {
    expect(nearbyHelp(cafe("nearby")))
      .toBe("We check once that you are within 500 m of Riverside Café. Your browser will ask for permission. Your exact position is not kept.");
  });
  it("tooFarMessage mentions a code only when a code can be used", () => {
    expect(tooFarMessage(cafe("nearby_or_code")))
      .toBe("You need to be within 500 m of Riverside Café to join without a code. Try again when you are there.");
    expect(tooFarMessage(cafe("nearby")))
      .toBe("You need to be within 500 m of Riverside Café to join. Try again when you are there.");
  });
  it("locationProblemMessage per problem and rule", () => {
    expect(locationProblemMessage("denied", cafe("nearby_or_code")))
      .toBe("We need your location once to check you're nearby. Allow it in your browser, or enter a code.");
    expect(locationProblemMessage("denied", cafe("nearby")))
      .toBe("We need your location once to check you're nearby. Allow it in your browser and try again.");
    expect(locationProblemMessage("unavailable", cafe("nearby"))).toBe("Couldn't get your location. Step outside or try again.");
    expect(locationProblemMessage("rate_limited", cafe("nearby"))).toBe("Too many attempts. Wait a minute and try again.");
    expect(locationProblemMessage("network", cafe("nearby"))).toBe("Couldn't check your location. Please try again.");
  });
});

describe("isJoinRefused", () => {
  it("recognises the three server refusals as apiRequest reports them", () => {
    expect(isJoinRefused("403: A valid invite code is required.")).toBe(true);
    expect(isJoinRefused("403: You need to be near the venue to join this server.")).toBe(true);
    expect(isJoinRefused("403: You need to be near the venue or have a valid invite code to join this server.")).toBe(true);
  });
  it("ignores everything else", () => {
    expect(isJoinRefused("409: Username already taken")).toBe(false);
    expect(isJoinRefused("403: Forbidden")).toBe(false);
    expect(isJoinRefused("500: A valid invite code is required.")).toBe(false);
    expect(isJoinRefused(undefined)).toBe(false);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npx vitest run tests/unit/clientJoinPolicy.test.ts`
Expected: FAIL — cannot resolve `@/lib/joinPolicy`.

- [ ] **Step 4: Write the module**

Create `client/src/lib/joinPolicy.ts`:

```ts
// Joining rule — everything the web client knows about it. Pure helpers are
// unit-tested in tests/unit/clientJoinPolicy.test.ts.
//
// Types only from @shared/schema: a value import would drag Drizzle into the
// browser bundle, so the rule list is repeated here and checked by `satisfies`.
import type { JoinRule, PublicJoinPolicy } from "@shared/schema";

const RULES = ["open", "code", "nearby", "nearby_or_code"] as const satisfies readonly JoinRule[];

/** What the sign-up carries to prove it may create an account. */
export type JoinPass = { inviteCode?: string; joinLatitude?: number; joinLongitude?: number };

/** Used whenever the rule cannot be loaded or makes no sense: require a code. */
export const FAIL_CLOSED_POLICY: PublicJoinPolicy = { rule: "code", venueName: null, radiusMeters: null };

export const usesLocation = (rule: JoinRule): boolean => rule === "nearby" || rule === "nearby_or_code";
export const usesCode = (rule: JoinRule): boolean => rule === "code" || rule === "nearby_or_code";

export function parsePublicJoinPolicy(data: unknown): PublicJoinPolicy {
  if (!data || typeof data !== "object") return FAIL_CLOSED_POLICY;
  const d = data as Record<string, unknown>;
  const rule = RULES.find((r) => r === d.rule);
  if (!rule) return FAIL_CLOSED_POLICY;
  if (!usesLocation(rule)) return { rule, venueName: null, radiusMeters: null };
  if (typeof d.venueName !== "string" || !d.venueName || typeof d.radiusMeters !== "number") return FAIL_CLOSED_POLICY;
  return { rule, venueName: d.venueName, radiusMeters: d.radiusMeters };
}

/** Never rejects: any failure is the fail-closed policy. */
export async function fetchJoinPolicy(): Promise<PublicJoinPolicy> {
  try {
    const res = await fetch("/api/join/policy", { credentials: "include" });
    if (!res.ok) return FAIL_CLOSED_POLICY;
    return parsePublicJoinPolicy(await res.json());
  } catch {
    return FAIL_CLOSED_POLICY;
  }
}

export function hasJoinPass(pass: JoinPass | null | undefined): boolean {
  if (!pass) return false;
  if (pass.inviteCode) return true;
  return typeof pass.joinLatitude === "number" && typeof pass.joinLongitude === "number";
}

export function formatRadius(meters: number): string {
  return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
}

const venueOf = (policy: PublicJoinPolicy) => policy.venueName ?? "the venue";
const radiusOf = (policy: PublicJoinPolicy) => formatRadius(policy.radiusMeters ?? 0);

export function joinIntro(policy: PublicJoinPolicy): string {
  if (!usesLocation(policy.rule)) {
    return "CoffeeShop is invite-only during the beta. Enter the code you were given to continue.";
  }
  const base = `This server is for people at ${venueOf(policy)}. If you are there now, you can join straight away.`;
  return usesCode(policy.rule) ? `${base} Otherwise you need an invitation code.` : base;
}

export function nearbyHelp(policy: PublicJoinPolicy): string {
  return `We check once that you are within ${radiusOf(policy)} of ${venueOf(policy)}. Your browser will ask for permission. Your exact position is not kept.`;
}

export function tooFarMessage(policy: PublicJoinPolicy): string {
  const how = usesCode(policy.rule) ? "to join without a code" : "to join";
  return `You need to be within ${radiusOf(policy)} of ${venueOf(policy)} ${how}. Try again when you are there.`;
}

export type JoinLocationProblem = "denied" | "unavailable" | "rate_limited" | "network";

export class JoinLocationError extends Error {
  constructor(public problem: JoinLocationProblem) {
    super(problem);
    this.name = "JoinLocationError";
  }
}

export function locationProblemMessage(problem: JoinLocationProblem, policy: PublicJoinPolicy): string {
  switch (problem) {
    case "denied":
      return usesCode(policy.rule)
        ? "We need your location once to check you're nearby. Allow it in your browser, or enter a code."
        : "We need your location once to check you're nearby. Allow it in your browser and try again.";
    case "unavailable":
      return "Couldn't get your location. Step outside or try again.";
    case "rate_limited":
      return "Too many attempts. Wait a minute and try again.";
    case "network":
      return "Couldn't check your location. Please try again.";
  }
}

/** One fresh, high-accuracy fix. Rejects with JoinLocationError. */
export function getBrowserPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new JoinLocationError("unavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      (err) => reject(new JoinLocationError(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/** UX pre-check; sign-up re-checks on the server. Rejects with JoinLocationError. */
export async function checkNearby(latitude: number, longitude: number): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch("/api/join/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ latitude, longitude }),
    });
  } catch {
    throw new JoinLocationError("network");
  }
  if (res.status === 429) throw new JoinLocationError("rate_limited");
  if (!res.ok) throw new JoinLocationError("network");
  const data = await res.json().catch(() => null);
  return data?.nearby === true;
}

/** apiRequest reports failures as "<status>: <message>". True for the three joining refusals. */
export function isJoinRefused(errorMessage: string | undefined): boolean {
  if (!errorMessage || !errorMessage.startsWith("403")) return false;
  const m = errorMessage.toLowerCase();
  return m.includes("invite code") || m.includes("near the venue");
}
```

- [ ] **Step 5: Run the tests and type-check**

Run: `npx vitest run tests/unit/clientJoinPolicy.test.ts && npm run check`
Expected: PASS (11 tests); `npm run check` exits 0.

- [ ] **Step 6: Commit**

```bash
git add client/src/lib/joinPolicy.ts tests/unit/clientJoinPolicy.test.ts
git commit -m "feat(join): web joinPolicy helpers — fail-closed parsing, copy, location check"
```

---

### Task 2: Admin "Joining" tab

**Files:**
- Create: `client/src/components/admin/JoiningSettings.tsx`
- Modify: `client/src/pages/admin.tsx` (imports ~line 6–15; tab list ~line 236; tab content after the invites `TabsContent`)
- Modify: `client/src/components/admin/UserManagement.tsx` (`interface User` ~line 11; row ~line 218)

**Interfaces:**
- Consumes (HTTP, Plan 1): `GET /api/admin/join-policy` → `{ rule, venueName, latitude, longitude, radiusMeters }`; `PUT /api/admin/join-policy` (same body) → `200` same shape, `400 { message, errors }`. `GET /api/admin/users` rows carry `joinedVia`.
- Consumes: `formatRadius`, `usesLocation`, `usesCode` (Task 1).
- Produces: default export `JoiningSettings` (no props); and in `client/src/lib/joinPolicy.ts`: `type JoinPolicyForm`, `toJoinPolicyForm(policy: JoinPolicy): JoinPolicyForm`, `parseNumber(s: string): number | null`, `buildPolicy(form: JoinPolicyForm): { ok: true; policy: JoinPolicy } | { ok: false; message: string }`.

- [ ] **Step 1: Write the failing test for the form helpers**

Append to `tests/unit/clientJoinPolicy.test.ts`:

```ts
import { buildPolicy, toJoinPolicyForm } from "@/lib/joinPolicy";

describe("buildPolicy (admin form → request body)", () => {
  const filled = { rule: "nearby" as const, venueName: " Riverside Café ", latitude: "23.81030", longitude: "90.41250", radiusMeters: "500" };

  it("builds a trimmed, numeric policy", () => {
    expect(buildPolicy(filled)).toEqual({
      ok: true,
      policy: { rule: "nearby", venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 },
    });
  });
  it("does not require a venue for open or code", () => {
    const r = buildPolicy({ rule: "code", venueName: "", latitude: "", longitude: "", radiusMeters: "" });
    expect(r).toEqual({ ok: true, policy: { rule: "code", venueName: null, latitude: null, longitude: null, radiusMeters: null } });
  });
  it("explains the first missing or out-of-range venue field", () => {
    expect(buildPolicy({ ...filled, venueName: "  " })).toEqual({ ok: false, message: "Enter the name newcomers will see." });
    expect(buildPolicy({ ...filled, latitude: "abc" })).toEqual({ ok: false, message: "Enter a latitude between -90 and 90." });
    expect(buildPolicy({ ...filled, longitude: "181" })).toEqual({ ok: false, message: "Enter a longitude between -180 and 180." });
    for (const radiusMeters of ["", "199", "100001", "500.5"]) {
      expect(buildPolicy({ ...filled, radiusMeters })).toEqual({ ok: false, message: "Enter a whole number of metres between 200 and 100000." });
    }
  });
  it("toJoinPolicyForm turns a stored policy into editable strings", () => {
    expect(toJoinPolicyForm({ rule: "nearby", venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 }))
      .toEqual({ rule: "nearby", venueName: "Riverside Café", latitude: "23.8103", longitude: "90.4125", radiusMeters: "500" });
    expect(toJoinPolicyForm({ rule: "open", venueName: null, latitude: null, longitude: null, radiusMeters: null }))
      .toEqual({ rule: "open", venueName: "", latitude: "", longitude: "", radiusMeters: "" });
  });
});
```

Run: `npx vitest run tests/unit/clientJoinPolicy.test.ts`
Expected: FAIL — `buildPolicy` is not exported from `@/lib/joinPolicy`.

- [ ] **Step 2: Add the form helpers to the lib**

In `client/src/lib/joinPolicy.ts`, change the type import at the top to:

```ts
import type { JoinPolicy, JoinRule, PublicJoinPolicy } from "@shared/schema";
```

and append at the end of the file:

```ts
// ── Admin form ───────────────────────────────────────────────────────────────
const RADIUS_MIN_M = 200;
const RADIUS_MAX_M = 100000;

/** Form state is strings so half-typed numbers are allowed while editing. */
export type JoinPolicyForm = { rule: JoinRule; venueName: string; latitude: string; longitude: string; radiusMeters: string };

export const toJoinPolicyForm = (p: JoinPolicy): JoinPolicyForm => ({
  rule: p.rule,
  venueName: p.venueName ?? "",
  latitude: p.latitude === null ? "" : String(p.latitude),
  longitude: p.longitude === null ? "" : String(p.longitude),
  radiusMeters: p.radiusMeters === null ? "" : String(p.radiusMeters),
});

export const parseNumber = (s: string): number | null => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));

/** The request body for PUT /api/admin/join-policy, or a message naming what is missing. */
export function buildPolicy(form: JoinPolicyForm): { ok: true; policy: JoinPolicy } | { ok: false; message: string } {
  const policy: JoinPolicy = {
    rule: form.rule,
    venueName: form.venueName.trim() || null,
    latitude: parseNumber(form.latitude),
    longitude: parseNumber(form.longitude),
    radiusMeters: parseNumber(form.radiusMeters),
  };
  if (!usesLocation(form.rule)) return { ok: true, policy };
  if (!policy.venueName) return { ok: false, message: "Enter the name newcomers will see." };
  if (policy.venueName.length > 60) return { ok: false, message: "The name can be at most 60 characters." };
  if (policy.latitude === null || policy.latitude < -90 || policy.latitude > 90) {
    return { ok: false, message: "Enter a latitude between -90 and 90." };
  }
  if (policy.longitude === null || policy.longitude < -180 || policy.longitude > 180) {
    return { ok: false, message: "Enter a longitude between -180 and 180." };
  }
  if (
    policy.radiusMeters === null || !Number.isInteger(policy.radiusMeters) ||
    policy.radiusMeters < RADIUS_MIN_M || policy.radiusMeters > RADIUS_MAX_M
  ) {
    return { ok: false, message: "Enter a whole number of metres between 200 and 100000." };
  }
  return { ok: true, policy };
}
```

Run: `npx vitest run tests/unit/clientJoinPolicy.test.ts`
Expected: PASS.

- [ ] **Step 3: Write the component**

Create `client/src/components/admin/JoiningSettings.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { useToast } from '../ui/use-toast';
import { AlertTriangle, Loader2, MapPin } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { buildPolicy, formatRadius, parseNumber, toJoinPolicyForm, usesCode, usesLocation, type JoinPolicyForm } from '@/lib/joinPolicy';
import type { JoinPolicy, JoinRule } from '@shared/schema';

const RULE_OPTIONS: { value: JoinRule; title: string; help: string }[] = [
  { value: 'open', title: 'Anyone', help: 'No code and no location check.' },
  { value: 'code', title: 'People with an invitation code', help: 'The strongest control. You decide exactly who gets in.' },
  { value: 'nearby', title: 'People who are nearby', help: 'Checked once, when they sign up. They stay members after they leave.' },
  { value: 'nearby_or_code', title: 'People who are nearby, or have a code', help: 'Visitors join on the spot; everyone else needs a code from you.' },
];

export default function JoiningSettings() {
  const [form, setForm] = useState<JoinPolicyForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useToast();

  useEffect(() => {
    fetch('/api/admin/join-policy', { credentials: 'include' })
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((p: JoinPolicy) => setForm(toJoinPolicyForm(p)))
      .catch(() => toast({ title: 'Error', description: 'Failed to load the joining rule', variant: 'destructive' }));
  }, [toast]);

  if (!form) {
    return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  const set = (patch: Partial<JoinPolicyForm>) => { setError(''); setForm({ ...form, ...patch }); };
  const needsVenue = usesLocation(form.rule);

  const useCurrentLocation = () => {
    if (!navigator.geolocation) { setError('This browser cannot provide a location.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        set({ latitude: pos.coords.latitude.toFixed(5), longitude: pos.coords.longitude.toFixed(5) });
      },
      () => { setLocating(false); setError('Could not get your location. Enter the coordinates by hand.'); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const save = async () => {
    const built = buildPolicy(form);
    if (!built.ok) { setError(built.message); return; }
    try {
      setSaving(true);
      const res = await apiRequest('PUT', '/api/admin/join-policy', built.policy);
      setForm(toJoinPolicyForm(await res.json()));
      toast({ title: 'Joining rule saved', description: 'It applies to new sign-ups immediately.' });
    } catch {
      setError('The server did not accept this rule. Check the venue fields and try again.');
    } finally {
      setSaving(false);
    }
  };

  const radius = parseNumber(form.radiusMeters);
  const venue = form.venueName.trim() || 'your venue';

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_34rem] flex-col gap-6">
        <fieldset className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
          <legend className="float-left w-full font-medium text-lg">Who can join</legend>
          <RadioGroup value={form.rule} onValueChange={(v) => set({ rule: v as JoinRule })} className="flex flex-col gap-4">
            {RULE_OPTIONS.map((o) => (
              <div key={o.value} className="flex items-start gap-3">
                <RadioGroupItem value={o.value} id={`join-rule-${o.value}`} className="mt-1" data-testid={`radio-join-rule-${o.value}`} />
                <Label htmlFor={`join-rule-${o.value}`} className="flex cursor-pointer flex-col gap-0.5 font-normal">
                  <span className="text-[15px] font-medium text-foreground">{o.title}</span>
                  <span className="text-[13px] leading-snug text-muted-foreground">{o.help}</span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        </fieldset>

        {needsVenue && (
          <fieldset className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
            <legend className="float-left w-full font-medium text-lg">Your venue</legend>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="venue-name">Name shown to newcomers</Label>
              <Input id="venue-name" value={form.venueName} maxLength={60} onChange={(e) => set({ venueName: e.target.value })} data-testid="input-venue-name" />
            </div>
            <div className="grid items-end gap-4 [grid-template-columns:repeat(auto-fit,minmax(11rem,1fr))]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="venue-lat">Latitude</Label>
                <Input id="venue-lat" inputMode="decimal" value={form.latitude} onChange={(e) => set({ latitude: e.target.value })} className="font-mono" data-testid="input-venue-latitude" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="venue-lng">Longitude</Label>
                <Input id="venue-lng" inputMode="decimal" value={form.longitude} onChange={(e) => set({ longitude: e.target.value })} className="font-mono" data-testid="input-venue-longitude" />
              </div>
              <Button type="button" variant="outline" onClick={useCurrentLocation} disabled={locating} className="gap-2" data-testid="button-venue-use-location">
                {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />} Use where I am now
              </Button>
            </div>
            <div className="flex max-w-xs flex-col gap-1.5">
              <Label htmlFor="venue-radius">Counts as nearby within</Label>
              <div className="flex items-center gap-2">
                <Input id="venue-radius" inputMode="numeric" value={form.radiusMeters} onChange={(e) => set({ radiusMeters: e.target.value })} className="font-mono" aria-describedby="venue-radius-help" data-testid="input-venue-radius" />
                <span className="text-[15px] text-muted-foreground">metres</span>
              </div>
              <p id="venue-radius-help" className="text-[13px] text-muted-foreground">Between 200 m and 100 km. Phones are not accurate enough for less.</p>
            </div>
          </fieldset>
        )}

        {error && <p className="text-sm text-destructive" role="alert" data-testid="text-joining-error">{error}</p>}

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={saving} data-testid="button-save-joining">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save joining rule'}
          </Button>
          <span className="text-[13px] text-muted-foreground">Applies immediately. Existing members are not affected.</span>
        </div>
      </div>

      <aside className="flex min-w-0 flex-[1_1_18rem] flex-col gap-4">
        <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-5">
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">what newcomers see</div>
          {form.rule === 'open' && <p className="text-sm text-muted-foreground">Nothing extra. Anyone can sign up.</p>}
          {usesLocation(form.rule) && (
            <p className="text-sm text-muted-foreground">
              "I'm here": within {radius === null ? '…' : formatRadius(radius)} of {venue}.
            </p>
          )}
          {usesCode(form.rule) && <p className="text-sm text-muted-foreground">"I have a code": any unused invitation code.</p>}
        </section>
        {needsVenue && (
          <div role="note" className="flex items-start gap-2 rounded-xl border border-border bg-card p-4">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
            <p className="text-[13px] leading-snug text-muted-foreground">
              A phone's location can be faked by someone determined. If it matters who gets in, use invitation codes.
              The venue's position can also be worked out by anyone, so never use a private address.
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
```

- [ ] **Step 4: Register the tab**

In `client/src/pages/admin.tsx`:

Change the lucide import line to add `DoorOpen`:

```tsx
import { Shield, Users, FileText, AlertTriangle, LogOut, Key, Flag, Bug, Lightbulb, Mail, DoorOpen } from 'lucide-react';
```

Add after the `import InviteRequestsQueue ...` line:

```tsx
import JoiningSettings from '../components/admin/JoiningSettings';
```

Change `<TabsList className="grid w-full grid-cols-7 mb-8">` to:

```tsx
          <TabsList className="grid w-full grid-cols-8 mb-8">
```

Directly after the invites `TabsTrigger` (the one containing `<Mail className="w-4 h-4" />` and `Invites`) add:

```tsx
            <TabsTrigger value="joining" className="flex items-center gap-2" data-testid="tab-joining">
              <DoorOpen className="w-4 h-4" />
              Joining
            </TabsTrigger>
```

Directly after the closing `</TabsContent>` of `<TabsContent value="invites">` add:

```tsx
          <TabsContent value="joining">
            <Card className="p-6">
              <JoiningSettings />
            </Card>
          </TabsContent>
```

- [ ] **Step 5: Show how an account joined**

In `client/src/components/admin/UserManagement.tsx`, add to `interface User`:

```tsx
  joinedVia?: 'open' | 'code' | 'nearby' | null;
```

Directly after the line `<span className="font-display text-foreground">{user.username}</span>` add:

```tsx
                        {user.joinedVia === 'nearby' && (
                          <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-cap text-muted-foreground" title="Joined by being near the venue — never vetted by an invitation">
                            joined nearby
                          </span>
                        )}
```

- [ ] **Step 6: Type-check, lint, build**

Run: `npm run check && npm run lint && npm run build`
Expected: all exit 0 (lint may print warnings; 0 errors).

- [ ] **Step 7: Verify in the browser**

```bash
PORT=5001 npm run dev
```

1. Create an admin if the dev database has none: `npx tsx scripts/createAdmin.ts`.
2. Open the admin panel (its path is `ADMIN_PANEL_PATH` in `shared/constants.ts`), sign in, open the **Joining** tab.
3. Confirm the currently effective rule is selected and the venue block is hidden for "Anyone" and "People with an invitation code".
4. Select "People who are nearby, or have a code" → the venue block appears. Press **Save** with it empty → the message "Enter the name newcomers will see." appears and nothing is saved.
5. Fill name `Riverside Café`, press **Use where I am now** (allow the browser prompt) → latitude and longitude fill in. Enter radius `500`. Save → toast "Joining rule saved".
6. In a terminal: `curl -s localhost:5001/api/join/policy` → `{"rule":"nearby_or_code","venueName":"Riverside Café","radiusMeters":500}` (no coordinates).
7. Reload the admin page → the saved values are shown.

Leave the server running for Task 3.

- [ ] **Step 8: Commit**

```bash
git add client/src/lib/joinPolicy.ts client/src/components/admin/JoiningSettings.tsx client/src/pages/admin.tsx client/src/components/admin/UserManagement.tsx tests/unit/clientJoinPolicy.test.ts
git commit -m "feat(join): admin Joining tab; show how each account joined"
```

---

### Task 3: Web sign-up honours the rule

**Files:**
- Create: `client/src/components/onboarding/NearbyCard.tsx`, `client/src/components/onboarding/JoinGate.tsx`
- Modify: `client/src/components/onboarding/InviteStep.tsx`, `client/src/components/onboarding/LandingPage.tsx`, `client/src/components/onboarding/OnboardingFlow.tsx`, `client/src/pages/home.tsx`

**Interfaces:**
- Consumes: everything Task 1 produces; existing `InviteCard({ onValid, onSignIn })`.
- Produces:
  - `NearbyCard({ policy, onNearby }: { policy: PublicJoinPolicy; onNearby: (pass: JoinPass) => void })`
  - `JoinGate({ policy, onPass, onSignIn }: { policy: PublicJoinPolicy; onPass: (pass: JoinPass) => void; onSignIn?: () => void })`
  - `InviteStep({ policy, onPass })`
  - `LandingPage` props `initialJoinPass?: JoinPass | null`, `onJoinPass?: (pass: JoinPass) => void`; `onStartBrewing` payload gains `joinLatitude?`, `joinLongitude?`
  - `OnboardingFlow` `initialData` and `onComplete` payload gain `joinLatitude?`, `joinLongitude?`

- [ ] **Step 1: `NearbyCard`**

Create `client/src/components/onboarding/NearbyCard.tsx`:

```tsx
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loader2, MapPin } from 'lucide-react';
import type { PublicJoinPolicy } from '@shared/schema';
import {
  checkNearby,
  getBrowserPosition,
  JoinLocationError,
  locationProblemMessage,
  nearbyHelp,
  tooFarMessage,
  type JoinPass,
} from '@/lib/joinPolicy';

/** "I'm here": one position fix, one yes/no from the server. The fix is kept only as the pass. */
export function NearbyCard({ policy, onNearby }: { policy: PublicJoinPolicy; onNearby: (pass: JoinPass) => void }) {
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');

  const check = async () => {
    setMessage('');
    setChecking(true);
    try {
      const pos = await getBrowserPosition();
      if (await checkNearby(pos.latitude, pos.longitude)) {
        onNearby({ joinLatitude: pos.latitude, joinLongitude: pos.longitude });
      } else {
        setMessage(tooFarMessage(policy));
      }
    } catch (e) {
      setMessage(locationProblemMessage(e instanceof JoinLocationError ? e.problem : 'network', policy));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4" data-testid="nearby-card">
      <div className="flex items-start gap-3">
        <MapPin className="mt-0.5 h-5 w-5 flex-none text-crema-text" aria-hidden="true" />
        <div>
          <p className="font-display text-lg leading-tight text-foreground">I'm here</p>
          <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{nearbyHelp(policy)}</p>
        </div>
      </div>
      {message && <p className="text-sm text-destructive" role="alert" data-testid="text-nearby-message">{message}</p>}
      <Button onClick={check} disabled={checking} className="gap-2 rounded-md py-4 text-base" data-testid="button-check-location">
        {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : message ? 'Check again' : 'Check my location'}
      </Button>
    </div>
  );
}
```

- [ ] **Step 2: `JoinGate`**

Create `client/src/components/onboarding/JoinGate.tsx`:

```tsx
import { Button } from '@/components/ui/button';
import { LogIn } from 'lucide-react';
import type { PublicJoinPolicy } from '@shared/schema';
import { usesCode, usesLocation, type JoinPass } from '@/lib/joinPolicy';
import { InviteCard } from './InviteCard';
import { NearbyCard } from './NearbyCard';

/** The cards a newcomer needs for this server's joining rule. Renders nothing for `open`. */
export function JoinGate({
  policy,
  onPass,
  onSignIn,
}: {
  policy: PublicJoinPolicy;
  onPass: (pass: JoinPass) => void;
  onSignIn?: () => void;
}) {
  const nearby = usesLocation(policy.rule);
  const code = usesCode(policy.rule);

  return (
    <div className="flex flex-col gap-4">
      {nearby && <NearbyCard policy={policy} onNearby={onPass} />}
      {nearby && code && (
        <div className="flex items-center gap-2.5">
          <span className="h-px flex-1 bg-border" />
          <span className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">or</span>
          <span className="h-px flex-1 bg-border" />
        </div>
      )}
      {code && <InviteCard onValid={(inviteCode) => onPass({ inviteCode })} onSignIn={onSignIn} />}
      {!code && onSignIn && (
        <Button onClick={onSignIn} variant="secondary" className="w-full gap-1.5 rounded-md" data-testid="button-join-sign-in">
          <LogIn className="h-4 w-4" /> Already have an account? Sign in
        </Button>
      )}
    </div>
  );
}
```

- [ ] **Step 3: `InviteStep` takes a policy**

In `client/src/components/onboarding/InviteStep.tsx`:

Replace the `InviteCard` import with:

```tsx
import type { PublicJoinPolicy } from '@shared/schema';
import { joinIntro, usesLocation, type JoinPass } from '@/lib/joinPolicy';
import { JoinGate } from './JoinGate';
```

Replace the function signature line with:

```tsx
export function InviteStep({ policy, onPass }: { policy: PublicJoinPolicy; onPass: (pass: JoinPass) => void }) {
```

Replace `<div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">invite only</div>` with:

```tsx
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            {usesLocation(policy.rule) ? 'join' : 'invite only'}
          </div>
```

Replace the block from `<h1 className="font-display text-2xl font-medium">You're invited</h1>` through the `<InviteCard ... />` line with:

```tsx
          <h1 className="font-display text-2xl font-medium">
            {usesLocation(policy.rule) ? `Join ${policy.venueName}` : "You're invited"}
          </h1>
          <p className="text-sm text-muted-foreground">{joinIntro(policy)}</p>
          <JoinGate policy={policy} onPass={onPass} onSignIn={() => setShowLoginModal(true)} />
```

- [ ] **Step 4: `LandingPage` carries a `JoinPass`**

In `client/src/components/onboarding/LandingPage.tsx`:

Replace `import { InviteCard } from './InviteCard';` with:

```tsx
import type { PublicJoinPolicy } from '@shared/schema';
import { fetchJoinPolicy, hasJoinPass, joinIntro, type JoinPass } from '@/lib/joinPolicy';
import { JoinGate } from './JoinGate';
```

In `LandingPageProps`, in the `onStartBrewing` payload type, add after `inviteCode?: string;`:

```tsx
    joinLatitude?: number;
    joinLongitude?: number;
```

and replace the two props

```tsx
  initialValidatedCode?: string | null;
  onCodeValidated?: (code: string) => void;
```

with:

```tsx
  // Preserves a pass the newcomer already earned (a validated code, or a
  // position inside the venue radius) across a cancel/409-retry round trip in
  // the parent (Home), which unmounts LandingPage and would otherwise wipe it.
  initialJoinPass?: JoinPass | null;
  onJoinPass?: (pass: JoinPass) => void;
```

(Delete the old two-line comment above `initialValidatedCode`.)

Replace the destructuring `{ onStartBrewing, initialValidatedCode, onCodeValidated }` with `{ onStartBrewing, initialJoinPass, onJoinPass }`.

Replace:

```tsx
  const [gateRequired, setGateRequired] = useState<boolean | null>(null);
  const [validatedCode, setValidatedCode] = useState<string | null>(initialValidatedCode ?? null);

  useEffect(() => {
    // Fail CLOSED: treat the gate as required unless the server explicitly says off.
    fetch('/api/invite/required', { credentials: 'include' })
      .then((r) => r.json())
      .then((d) => setGateRequired(d?.required !== false))
      .catch(() => setGateRequired(true));
  }, []);
```

with:

```tsx
  // null = still loading. fetchJoinPolicy fails CLOSED (to "code") on any error.
  const [policy, setPolicy] = useState<PublicJoinPolicy | null>(null);
  const [joinPass, setJoinPass] = useState<JoinPass | null>(initialJoinPass ?? null);

  useEffect(() => {
    fetchJoinPolicy().then(setPolicy);
  }, []);
```

In `handleStartBrewing`, replace `inviteCode: validatedCode ?? undefined,` with:

```tsx
      ...(joinPass ?? {}),
```

Replace `{gateRequired === true && (` with `{policy?.rule === 'code' && (`.

Replace `{gateRequired === null ? (` with `{policy === null ? (`.

Replace the block:

```tsx
        ) : gateRequired && !validatedCode ? (
          <div className="mt-8">
            <p className="text-sm text-muted-foreground">
              CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
            </p>
            <div className="mt-4">
              <InviteCard
                onValid={(code) => {
                  setValidatedCode(code);
                  onCodeValidated?.(code);
                }}
                onSignIn={() => setShowLoginModal(true)}
              />
            </div>
          </div>
```

with:

```tsx
        ) : policy.rule !== 'open' && !hasJoinPass(joinPass) ? (
          <div className="mt-8">
            <p className="text-sm text-muted-foreground">{joinIntro(policy)}</p>
            <div className="mt-4">
              <JoinGate
                policy={policy}
                onPass={(pass) => {
                  setJoinPass(pass);
                  onJoinPass?.(pass);
                }}
                onSignIn={() => setShowLoginModal(true)}
              />
            </div>
          </div>
```

Run: `grep -n "gateRequired\|validatedCode\|InviteCard" client/src/components/onboarding/LandingPage.tsx`
Expected: no output.

- [ ] **Step 5: `OnboardingFlow` passes it through**

In `client/src/components/onboarding/OnboardingFlow.tsx`:

Add to the imports:

```tsx
import type { PublicJoinPolicy } from '@shared/schema';
import { fetchJoinPolicy, hasJoinPass, type JoinPass } from '@/lib/joinPolicy';
```

In `OnboardingFlowProps`, add after **each** of the two `inviteCode?: string;` lines (in `initialData` and in the `onComplete` payload):

```tsx
    joinLatitude?: number;
    joinLongitude?: number;
```

Replace:

```tsx
  const [inviteCode, setInviteCode] = useState<string>(initialData.inviteCode ?? '');
```

with:

```tsx
  // What lets this newcomer create an account: a validated code and/or a position
  // inside the venue radius. Normally earned on the landing page and passed in.
  const [joinPass, setJoinPass] = useState<JoinPass>({
    inviteCode: initialData.inviteCode,
    joinLatitude: initialData.joinLatitude,
    joinLongitude: initialData.joinLongitude,
  });
  const [policy, setPolicy] = useState<PublicJoinPolicy | null>(null);
```

Replace the whole first `useEffect` (the one whose body starts with the comment `// Fail CLOSED: show the invite step unless the server explicitly says the gate is off.`) with:

```tsx
  useEffect(() => {
    // The landing page is the gate; if it already produced a pass, start at terms.
    if (hasJoinPass(joinPass)) return;
    // Otherwise show the join step unless the rule is "open". fetchJoinPolicy fails
    // CLOSED (to "code"), so a failed config fetch can never open sign-up.
    fetchJoinPolicy().then((p) => {
      if (p.rule !== 'open') {
        setPolicy(p);
        setStep('invite');
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
```

Replace:

```tsx
  if (step === 'invite') {
    return <InviteStep onValid={(code) => { setInviteCode(code); setStep('terms'); }} />;
  }
```

with:

```tsx
  if (step === 'invite' && policy) {
    return <InviteStep policy={policy} onPass={(pass) => { setJoinPass(pass); setStep('terms'); }} />;
  }
```

There are three `onComplete({ ... })` calls that pass `inviteCode`. In each, replace the `inviteCode` property with `...joinPass`:

1. In `requestBrowserLocation`'s success callback, `inviteCode,` → `...joinPass,`
2. In the "Anywhere on earth" button: `onComplete({ latitude: null, longitude: null, country: null, city: null, inviteCode });` → `onComplete({ latitude: null, longitude: null, country: null, city: null, ...joinPass });`
3. In the city-picker completion, `inviteCode,` → `...joinPass,`

Run: `grep -n "inviteCode\b" client/src/components/onboarding/OnboardingFlow.tsx`
Expected: only the two type lines and the one `inviteCode: initialData.inviteCode,` line.

- [ ] **Step 6: `home.tsx` holds and sends the pass**

In `client/src/pages/home.tsx`:

Add to the imports:

```tsx
import { isJoinRefused, type JoinPass } from '@/lib/joinPolicy';
```

In **each** of the four object types that contain `inviteCode?: string;` (the `landingData` state type, the mutation's `userData` type, `handleLandingComplete`'s parameter, `handleOnboardingComplete`'s parameter) add directly after that line:

```tsx
    joinLatitude?: number;
    joinLongitude?: number;
```

Replace:

```tsx
  // Lifted from LandingPage so cancel/409-retry (which unmount LandingPage) don't
  // lose a code the user already validated against the invite gate.
  const [validatedCode, setValidatedCode] = useState<string | null>(null);
```

with:

```tsx
  // Lifted from LandingPage so cancel/409-retry (which unmount LandingPage) don't
  // lose the pass the newcomer already earned (validated code or nearby position).
  const [joinPass, setJoinPass] = useState<JoinPass | null>(null);
```

In `onSuccess`, replace `setValidatedCode(null);` with `setJoinPass(null);`.

In `onError`, replace:

```tsx
      const isStaleInviteCode =
        error.message?.includes('403') && error.message?.toLowerCase().includes('invite code');
```

with:

```tsx
      // The server refused the joining rule at creation time (a code claimed or
      // revoked since validation, or the position no longer inside the radius):
      // clear the lifted pass + landing data so the join gate re-shows.
      const joinRefused = isJoinRefused(error.message);
```

and replace:

```tsx
      } else if (isStaleInviteCode) {
        setValidatedCode(null);
        setLandingData(null);
        toast({
          title: "Invite code no longer valid",
          description: "That code has already been used or revoked. Please enter a different code.",
          variant: "destructive"
        });
```

with:

```tsx
      } else if (joinRefused) {
        const usedCode = !!joinPass?.inviteCode;
        setJoinPass(null);
        setLandingData(null);
        toast({
          title: usedCode ? "Invite code no longer valid" : "Couldn't confirm you can join",
          description: usedCode
            ? "That code has already been used or revoked. Please enter a different code."
            : "We couldn't confirm you are near the venue. Please check your location again.",
          variant: "destructive"
        });
```

(Delete the four-line `// Stale invite code ...` comment that preceded `isStaleInviteCode`.)

In `handleOnboardingComplete`'s `createAnonymousUserMutation.mutate({ ... })`, add after `inviteCode: additionalData.inviteCode,`:

```tsx
      joinLatitude: additionalData.joinLatitude,
      joinLongitude: additionalData.joinLongitude,
```

In the `<LandingPage ... />` element, replace:

```tsx
          initialValidatedCode={validatedCode}
          onCodeValidated={setValidatedCode}
```

with:

```tsx
          initialJoinPass={joinPass}
          onJoinPass={setJoinPass}
```

`<OnboardingFlow initialData={landingData} ... />` needs no change: `landingData` now carries `joinLatitude` / `joinLongitude`. Run:

```bash
grep -n "validatedCode\|isStaleInviteCode" client/src/pages/home.tsx
```

Expected: no output.

- [ ] **Step 7: Type-check, lint, build, unit tests**

Run: `npm run check && npm run lint && npm run build && npx vitest run tests/unit/clientJoinPolicy.test.ts`
Expected: all exit 0.

- [ ] **Step 8: Verify each rule in the browser**

With the dev server from Task 2 still running on port 5001, use a private window for sign-up (so no session exists) and the admin tab to change the rule.

| Rule set in admin | Expected at `http://localhost:5001/` |
|---|---|
| Anyone | No gate: the sign-up form shows straight away. No "invite only" line. |
| Invitation code | Exactly today's screen: "invite only", sign-in block, code field, "Request an invitation". |
| Nearby (venue = "Use where I am now", radius 500) | Intro "This server is for people at Riverside Café. If you are there now, you can join straight away." One card "I'm here". No code field. Press **Check my location**, allow → the sign-up form appears. Complete sign-up choosing "Anywhere on earth" → account is created. |
| Nearby, with latitude `0` and longitude `0` saved | Press **Check my location** → "You need to be within 500 m of Riverside Café to join. Try again when you are there." Button reads "Check again". |
| Nearby or code (venue far away as above) | Both cards with "or" between. Location check shows "…to join without a code…". Entering a valid code (mint one: `DATABASE_URL=<dev url> npx tsx scripts/mintInviteCodes.ts --count 1`) lets sign-up proceed. |
| Nearby, browser location blocked for the site | "We need your location once to check you're nearby. Allow it in your browser and try again." |

Then, in the admin **Users** tab, confirm the account created under the nearby rule shows the "joined nearby" label and that its stored location is empty when "Anywhere on earth" was chosen:

```bash
psql "<dev DATABASE_URL>" -c "select username, joined_via, latitude, longitude from users order by created_at desc limit 3;"
```

Expected: `joined_via = nearby`, `latitude` and `longitude` null for that account.

Finally set the rule back to what the dev database had before, and stop the server.

- [ ] **Step 9: Commit**

```bash
git add client/src/components/onboarding/NearbyCard.tsx client/src/components/onboarding/JoinGate.tsx client/src/components/onboarding/InviteStep.tsx client/src/components/onboarding/LandingPage.tsx client/src/components/onboarding/OnboardingFlow.tsx client/src/pages/home.tsx
git commit -m "feat(join): web sign-up honours the joining rule (code, nearby, or either)"
```

---

### Task 4: Knowledge base and full verification

**Files:**
- Modify: `docs/01_development/02_repo_structure.md`, `docs/00_overview/03_feature_overview.md`, `docs/00_overview/04_roadmap.md`, `docs/05_operations/01_daily_operations.md`

- [ ] **Step 1: Repo structure**

`docs/01_development/02_repo_structure.md` lists client files as comment lines inside a tree. Using the same leading whitespace as the neighbouring line each time:

Directly after the line containing `admin/InviteRequestsQueue.tsx —` add:

```
#   admin/JoiningSettings.tsx — admin "Joining" tab: rule, venue name, location, radius
```

Directly after the line containing `onboarding/InviteCard.tsx —` add:

```
#   onboarding/JoinGate.tsx + NearbyCard.tsx — which cards a newcomer sees for the joining rule; "I'm here" location check
```

Change the line `└── lib/               # Utilities: queryClient, apiClient, analytics, avatar helpers` to:

```
└── lib/               # Utilities: queryClient, apiClient, analytics, avatar helpers, joinPolicy (joining rule: fail-closed parsing, copy, location check, admin form)
```

- [ ] **Step 2: Feature overview and roadmap**

In `docs/00_overview/03_feature_overview.md`, add this section directly before the `## Location Modes` heading:

```markdown
## Joining Rules

A server owner chooses who may create an account, in the admin panel's **Joining** tab: anyone, people with an invitation code, people who are near a venue, or either of the last two. "Nearby" is checked once, at sign-up, against a venue location and radius (200 m – 100 km) the owner sets; people who join that way stay members after they leave. A device location can be faked, so the nearby rule is a convenience for real visitors, not access control. coffeeshop.chat itself uses invitation codes.

```

Plan 1's docs describe the admin Joining tab as *planned* and tell owners to call `PUT /api/admin/join-policy` directly. Now that the tab exists, update those passages to say the rule is set in the admin panel's **Joining** tab (the endpoint remains for scripting). Find them with `grep -rn "Joining tab\|join-policy" CLAUDE.md docs --include='*.md' | grep -v superpowers` — expect `CLAUDE.md` (the `INVITE_GATE_ENABLED` bullet and the "Joining rules" section), `docs/01_development/06_api_and_websocket.md` and `docs/03_hosting/07_go_live_checklist.md`. Add those files to this task's commit.

In `docs/00_overview/04_roadmap.md`, replace the row added by Plan 1 that begins `| Joining rules (server) | Done |` (it sits under `### Joining rules (2026-12)`) with:

```markdown
| Joining rules (server + web) | Done | Per-server rule set at runtime in the admin Joining tab: open / code / nearby / nearby-or-code; location checked once at sign-up. Mobile sign-up follows in plan 3 |
```

- [ ] **Step 3: Operations**

In `docs/05_operations/01_daily_operations.md`, in `## 7. Admin Panel Spot-Check`, add this bullet directly after the bullet that begins `- Invite Requests tab:`:

```markdown
- Joining tab: the rule is what you expect. A change applies to new sign-ups immediately and is recorded in the admin log (`update_join_policy`; venue coordinates are not logged); existing members are never affected. In the Users tab, a "joined nearby" label marks accounts that joined without an invitation.
```

- [ ] **Step 4: Full verification**

```bash
npm run check
npm run lint
npm run build
npm audit --audit-level=high
npm test
```

Expected: every command exits 0. A single `ETIMEDOUT` in an unrelated supertest file is a known intermittent — re-run that file alone and then the suite once more.

- [ ] **Step 5: Commit**

```bash
git add docs/01_development/02_repo_structure.md docs/00_overview/03_feature_overview.md docs/00_overview/04_roadmap.md docs/05_operations/01_daily_operations.md
git commit -m "docs(join): knowledge base for joining rules (web)"
```
