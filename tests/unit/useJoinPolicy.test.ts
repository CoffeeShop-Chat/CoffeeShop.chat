/** @vitest-environment jsdom */

// The hook behind the sign-up page's three states: loading, ready, and
// "could not be read". The loader it calls is tested in clientJoinPolicy.test.ts;
// here it is a stand-in the test answers by hand.

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const loader = vi.hoisted(() => ({ load: null as any }));
vi.mock("@/lib/joinPolicy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/joinPolicy")>()),
  loadJoinPolicy: (...args: unknown[]) => loader.load(...args),
}));

import {
  useJoinPolicy,
  JOIN_POLICY_QUIET_RETRY_MS,
  JOIN_POLICY_QUIET_JITTER_MS,
  JOIN_POLICY_QUIET_RETRIES,
  type JoinPolicyState,
} from "@/hooks/useJoinPolicy";

const OPEN = { rule: "open", venueName: null, radiusMeters: null } as const;
/** Long enough for one quiet try to have started, whatever the jitter. */
const QUIET_WAIT = JOIN_POLICY_QUIET_RETRY_MS + JOIN_POLICY_QUIET_JITTER_MS;

let container: HTMLDivElement;
let root: Root | null = null;
let seen: { state: JoinPolicyState; retry: () => void };

function Probe() {
  seen = useJoinPolicy();
  return null;
}

/** A load the test answers by hand. */
function pending() {
  let answer!: (result: unknown) => void;
  const promise = new Promise((resolve) => { answer = resolve; });
  return { promise, answer };
}

const mount = async () => {
  await act(async () => { root?.render(React.createElement(Probe)); });
};
const unmount = async () => {
  await act(async () => { root?.unmount(); });
  root = null;
};
const tick = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  loader.load = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) await unmount();
  container.remove();
  vi.useRealTimers();
});

it("is loading until the rule arrives, then ready with it", async () => {
  const first = pending();
  loader.load.mockReturnValueOnce(first.promise);
  await mount();
  expect(seen.state).toEqual({ status: "loading" });
  expect(loader.load).toHaveBeenCalledTimes(1);
  expect(loader.load).toHaveBeenLastCalledWith({});

  await act(async () => { first.answer({ ok: true, policy: OPEN }); });
  expect(seen.state).toEqual({ status: "ready", policy: OPEN });
});

it("says unavailable when the rule could not be read, and guesses no rule", async () => {
  loader.load.mockResolvedValueOnce({ ok: false });
  await mount();
  expect(seen.state).toEqual({ status: "unavailable" });
});

it("Try again shows loading at once and reads the rule afresh", async () => {
  loader.load.mockResolvedValueOnce({ ok: false });
  await mount();
  const second = pending();
  loader.load.mockReturnValueOnce(second.promise);

  await act(async () => { seen.retry(); });
  expect(seen.state).toEqual({ status: "loading" });
  expect(loader.load).toHaveBeenCalledTimes(2);
  expect(loader.load).toHaveBeenLastCalledWith({});

  await act(async () => { second.answer({ ok: true, policy: OPEN }); });
  expect(seen.state).toEqual({ status: "ready", policy: OPEN });

  // The quiet try the first failure had scheduled was dropped.
  await tick(QUIET_WAIT * 2);
  expect(loader.load).toHaveBeenCalledTimes(2);
});

it("tries again quietly while the message is up, and becomes ready with no click", async () => {
  loader.load.mockResolvedValueOnce({ ok: false });
  await mount();
  expect(seen.state.status).toBe("unavailable");

  await tick(JOIN_POLICY_QUIET_RETRY_MS - 1);
  expect(loader.load).toHaveBeenCalledTimes(1);

  const second = pending();
  loader.load.mockReturnValueOnce(second.promise);
  await tick(JOIN_POLICY_QUIET_JITTER_MS + 1);
  expect(loader.load).toHaveBeenCalledTimes(2);
  // One request per quiet try, so many waiting tabs stay cheap for the server.
  expect(loader.load).toHaveBeenLastCalledWith({ tries: 1 });
  // The message stays while the quiet try runs: no flicker to a spinner.
  expect(seen.state.status).toBe("unavailable");

  await act(async () => { second.answer({ ok: true, policy: OPEN }); });
  expect(seen.state).toEqual({ status: "ready", policy: OPEN });
});

it("stops the quiet tries after a while and leaves the button", async () => {
  loader.load.mockResolvedValue({ ok: false });
  await mount();
  for (let i = 0; i < JOIN_POLICY_QUIET_RETRIES; i++) await tick(QUIET_WAIT);
  expect(loader.load).toHaveBeenCalledTimes(1 + JOIN_POLICY_QUIET_RETRIES);

  await tick(QUIET_WAIT * 3);
  expect(loader.load).toHaveBeenCalledTimes(1 + JOIN_POLICY_QUIET_RETRIES);
  expect(seen.state.status).toBe("unavailable");

  // A click starts the count again.
  await act(async () => { seen.retry(); });
  await tick(QUIET_WAIT);
  expect(loader.load).toHaveBeenCalledTimes(3 + JOIN_POLICY_QUIET_RETRIES);
});

it("stops when the page goes away", async () => {
  loader.load.mockResolvedValue({ ok: false });
  await mount();
  await unmount();
  await tick(QUIET_WAIT * 2);
  expect(loader.load).toHaveBeenCalledTimes(1);
});

it("ignores the answer to a try that Try again has replaced", async () => {
  loader.load.mockResolvedValueOnce({ ok: false });
  await mount();
  const quiet = pending();
  loader.load.mockReturnValueOnce(quiet.promise);
  await tick(QUIET_WAIT);
  expect(loader.load).toHaveBeenCalledTimes(2);

  const clicked = pending();
  loader.load.mockReturnValueOnce(clicked.promise);
  await act(async () => { seen.retry(); });
  expect(seen.state).toEqual({ status: "loading" });

  // The quiet try answers late. It must not bring the message back.
  await act(async () => { quiet.answer({ ok: false }); });
  expect(seen.state).toEqual({ status: "loading" });
  await tick(QUIET_WAIT);
  expect(loader.load).toHaveBeenCalledTimes(3);

  await act(async () => { clicked.answer({ ok: true, policy: OPEN }); });
  expect(seen.state).toEqual({ status: "ready", policy: OPEN });
});

it("tries at once when the connection comes back, without waiting for the timer", async () => {
  loader.load.mockResolvedValueOnce({ ok: false });
  await mount();
  loader.load.mockResolvedValueOnce({ ok: true, policy: OPEN });

  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(loader.load).toHaveBeenCalledTimes(2);
  expect(loader.load).toHaveBeenLastCalledWith({ tries: 1 });
  expect(seen.state).toEqual({ status: "ready", policy: OPEN });
});

it("tries at once when the tab is brought back to the front, even after the quiet tries ran out", async () => {
  loader.load.mockResolvedValue({ ok: false });
  await mount();
  for (let i = 0; i < JOIN_POLICY_QUIET_RETRIES; i++) await tick(QUIET_WAIT);
  const before = loader.load.mock.calls.length;

  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(loader.load).toHaveBeenCalledTimes(before + 1);
  expect(loader.load).toHaveBeenLastCalledWith({ tries: 1 });
});

it("does not listen for the connection or the tab once the rule is known", async () => {
  loader.load.mockResolvedValueOnce({ ok: true, policy: OPEN });
  await mount();
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(loader.load).toHaveBeenCalledTimes(1);
});

