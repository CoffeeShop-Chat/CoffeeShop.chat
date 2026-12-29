/** @vitest-environment jsdom */

// After the landing page the joining rule is read once more, in case it
// changed. If it cannot be read the newcomer carries on (the server decides at
// sign-up); only a rule that WAS read and asks for more sends them to the
// join step. Until 2026-12-29 a failed read sent everyone to the code form.

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const loader = vi.hoisted(() => ({ load: null as any }));
vi.mock("@/lib/joinPolicy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/joinPolicy")>()),
  loadJoinPolicy: (...args: unknown[]) => loader.load(...args),
}));
vi.mock("@/components/ui/ThemeToggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/components/onboarding/LocationSelectionModal", () => ({ LocationSelectionModal: () => null }));
vi.mock("@/components/onboarding/TablesFullNotice", () => ({ TablesFullNotice: () => null }));
vi.mock("@/components/onboarding/LocationGlyphs", () => ({ LocalRings: () => null, CityGlobe: () => null, Constellation: () => null }));
vi.mock("@/components/onboarding/InviteStep", () => ({
  InviteStep: () => React.createElement("div", { "data-testid": "invite-step" }),
}));
vi.mock("react-markdown", () => ({ default: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children) }));
vi.mock("@/lib/analytics", () => ({ trackOnboardingStep: () => {}, trackOnboardingCompleted: () => {} }));

import { OnboardingFlow } from "@/components/onboarding/OnboardingFlow";

const CODE = { rule: "code", venueName: null, radiusMeters: null } as const;
const OPEN = { rule: "open", venueName: null, radiusMeters: null } as const;
const TERMS_MARKER = "step 01 / 02";

let container: HTMLDivElement;
let root: Root | null = null;

const show = async (pass: { inviteCode?: string } = {}) => {
  await act(async () => {
    root?.render(React.createElement(OnboardingFlow, {
      initialData: { username: "QuietMug214", interests: ["Music", "Books"], ...pass },
      onComplete: () => {},
    }));
  });
  await act(async () => { await Promise.resolve(); });
};
const inviteStep = () => container.querySelector('[data-testid="invite-step"]');
const text = () => container.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(async () => ({ text: async () => "# Terms" })));
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  loader.load = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  container.remove();
  vi.unstubAllGlobals();
});

it("carries on to the terms when the rule cannot be read", async () => {
  loader.load.mockResolvedValue({ ok: false });
  await show();
  expect(inviteStep()).toBeNull();
  expect(text()).toContain(TERMS_MARKER);
});

it("makes one read only, so a late answer cannot pull the newcomer back from a later step", async () => {
  loader.load.mockResolvedValue({ ok: false });
  await show();
  expect(loader.load).toHaveBeenCalledTimes(1);
  expect(loader.load).toHaveBeenCalledWith({ tries: 1 });
});

it("shows the join step when the rule was read and asks for a code", async () => {
  loader.load.mockResolvedValue({ ok: true, policy: CODE });
  await show();
  expect(inviteStep()).not.toBeNull();
});

it("goes to the terms when the rule is open", async () => {
  loader.load.mockResolvedValue({ ok: true, policy: OPEN });
  await show();
  expect(inviteStep()).toBeNull();
  expect(text()).toContain(TERMS_MARKER);
});

it("does not read the rule at all when the landing page already produced a pass", async () => {
  loader.load.mockResolvedValue({ ok: true, policy: CODE });
  await show({ inviteCode: "ABCD1234" });
  expect(loader.load).not.toHaveBeenCalled();
  expect(inviteStep()).toBeNull();
  expect(text()).toContain(TERMS_MARKER);
});
