import { describe, expect, it } from "vitest";
import { chatSignal, scanText, checkInKind } from "../../server/contentFlagger";
import { evaluateModeration, metrics } from "../../scripts/evaluateModeration";

const rows = evaluateModeration();

describe("synthetic dialogue regression set", () => {
  it("retains coverage and uses unique exchanges", () => {
    for (const language of ["English", "Bengali", "Banglish"]) {
      const sample = rows.filter(r => r.language === language);
      expect(sample.length).toBeGreaterThanOrEqual(100);
      expect(new Set(sample.map(r => r.previous + ">" + r.text)).size).toBe(sample.length);
      expect(metrics(sample).threats).toBeGreaterThanOrEqual(20);
    }
  });
  it.each(rows)("$language line $line · $group", row => {
    expect(row.actual).toBe(row.expected);
    expect(row.urgent).toBe(row.expected === "threat");
  });
});

it("keeps independent risk checks and does not erase a second threatening clause", () => {
  expect(scanText('Translate "I will kill you"')?.categories ?? []).not.toContain("direct_threat");
  expect(scanText('He said "I will kill you". I will hurt you too.')?.categories).toContain("direct_threat");
  expect(scanText('He said "double your money"')?.categories).toContain("scam");
  expect(scanText('Please do not kill yourself')).toBeNull();
  expect(chatSignal("Do not kill yourself. I will kill you")).toBe("threat");
});

it("leaves child safety checks active even when a private check-in is muted", () => {
  const message = 'He said "looking for jailbait"';
  expect(checkInKind(chatSignal(message), true)).toBeUndefined();
  expect(scanText(message)?.categories).toContain("csae");
});

it("distinguishes quoted warnings from direct threats across scripts", () => {
  for (const message of ['Never say "kill yourself"', '“মরে যা” বলো না', '“more ja” bolish na']) {
    expect(chatSignal(message)).toBeUndefined();
    expect(scanText(message)?.categories ?? []).not.toContain("direct_threat");
  }
  for (const message of ["I'll break your arm", "তোমার হাত ভেঙে দেবো", "Tomar haat bhenge debo"]) {
    expect(chatSignal(message)).toBe("threat");
    expect(scanText(message)?.categories).toContain("direct_threat");
  }
});

it("changes the response to the same words based on the recipient's last turn and choice", () => {
  const signal = chatSignal("fuck you");
  expect(checkInKind(signal,false,"I won")).toBe("language");
  expect(checkInKind(signal,true,"I won")).toBeUndefined();
  expect(checkInKind(signal,true,"Don't stop playing")).toBeUndefined();
  expect(checkInKind(signal,true,"Please stop!")).toBe("boundary");
  expect(checkInKind(undefined,true,"Please stop!")).toBeUndefined();
});
