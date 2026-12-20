// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Duels from "@/pages/duels";
import { duelApi } from "@/lib/duelApi";

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ user: { id: "me", username: "Pat" } }) }));
vi.mock("@/components/friends/AddFriend", () => ({ AddFriend: () => null }));
vi.mock("@/lib/duelApi", () => ({ duelApi: {
  stats: vi.fn(async () => ({stats:null})),
  list: vi.fn(async () => ({duels:[]})),
  create: vi.fn(async () => ({duel:{id:"game",isBotOpponent:false}, opponentUsername:"Alex"})),
  next: vi.fn(async () => ({question:{
    questionId:"ticket", index:0, total:2, question:"Pick one", options:["A","B"],
    interest:"Science", difficulty:"easy", timerMs:15000, remainingMs:500,
  }})),
  answer: vi.fn(async () => ({accepted:true, isCorrect:false, correctAnswer:"B", timedOut:true, runComplete:false})),
}}));

it("uses the server countdown and never starts another question after leaving", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(React.createElement(Duels)));
    const find = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("Find a duel"));
    await act(async () => find!.click());
    await act(async () => vi.advanceTimersByTimeAsync(900));
    expect(container.querySelector('[role="timer"]')?.textContent).toBe("1");
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(duelApi.answer).toHaveBeenCalledWith("game","ticket","__timeout__");
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Leave duel"]')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(duelApi.next).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Find a duel");
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
