/** @vitest-environment jsdom */

// What the sign-up page shows for each state of the joining rule. Until
// 2026-12-29 a rule that could not be read was shown as "invite only" with a
// code form, which on an open server turned real people away during any
// hiccup. The hook that produces the state is tested in useJoinPolicy.test.ts.

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { JoinPolicyState } from "@/hooks/useJoinPolicy";
import { JOIN_UNAVAILABLE_MESSAGE } from "@/lib/joinPolicy";

const join = vi.hoisted(() => ({ state: { status: "loading" } as unknown, retry: (() => {}) as () => void }));
vi.mock("@/hooks/useJoinPolicy", () => ({ useJoinPolicy: () => ({ state: join.state, retry: join.retry }) }));
vi.mock("@/components/ui/ThemeToggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/components/ui/CoffeeMark", () => ({ CoffeeMark: () => null }));
vi.mock("@/components/ui/StampAvatar", () => ({ StampAvatar: () => null }));
vi.mock("@/components/auth/LoginModal", () => ({ LoginModal: () => null }));
vi.mock("@/components/auth/PasswordResetModal", () => ({ PasswordResetModal: () => null }));
vi.mock("@/components/onboarding/TablesFullNotice", () => ({ TablesFullNotice: () => null }));
vi.mock("@/components/onboarding/JoinGate", () => ({
  JoinGate: () => React.createElement("div", { "data-testid": "join-gate" }),
}));
vi.mock("@/components/ui/select", () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children);
  return { Select: Passthrough, SelectContent: () => null, SelectItem: () => null, SelectTrigger: Passthrough, SelectValue: () => null };
});
vi.mock("@/components/ui/checkbox", () => ({ Checkbox: () => React.createElement("input", { type: "checkbox" }) }));

import { LandingPage } from "@/components/onboarding/LandingPage";

const OPEN = { rule: "open", venueName: null, radiusMeters: null } as const;
const CODE = { rule: "code", venueName: null, radiusMeters: null } as const;
const FORM_MARKER = "01 · your handle";

let container: HTMLDivElement;
let root: Root | null = null;

const show = async (state: JoinPolicyState) => {
  join.state = state;
  await act(async () => {
    root?.render(React.createElement(LandingPage, { onStartBrewing: () => {} }));
  });
};
const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = () => container.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  join.retry = vi.fn();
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

it("while the rule loads: neither the form, nor the gate, nor the message", async () => {
  await show({ status: "loading" });
  expect(byTestId("join-unavailable")).toBeNull();
  expect(byTestId("join-gate")).toBeNull();
  expect(text()).not.toContain(FORM_MARKER);
});

it("when the rule cannot be read: says so, offers another try, and never says invite", async () => {
  await show({ status: "unavailable" });

  expect(byTestId("join-unavailable")?.querySelector("p")?.textContent).toBe(JOIN_UNAVAILABLE_MESSAGE);
  expect(text()).not.toMatch(/invit/i);
  expect(byTestId("join-gate")).toBeNull();
  expect(text()).not.toContain(FORM_MARKER);
  // People who already have an account can still sign in.
  expect(byTestId("button-login")).not.toBeNull();

  await act(async () => { byTestId("button-join-retry")?.click(); });
  expect(join.retry).toHaveBeenCalledTimes(1);
});

it("rule code: the gate and the words invite only", async () => {
  await show({ status: "ready", policy: CODE });
  expect(byTestId("join-gate")).not.toBeNull();
  expect(text()).toContain("invite only");
  expect(byTestId("join-unavailable")).toBeNull();
  expect(text()).not.toContain(FORM_MARKER);
});

it("rule open: the sign-up form, no gate, no invite wording", async () => {
  await show({ status: "ready", policy: OPEN });
  expect(text()).toContain(FORM_MARKER);
  expect(byTestId("join-gate")).toBeNull();
  expect(byTestId("join-unavailable")).toBeNull();
  expect(text()).not.toMatch(/invit/i);
});
