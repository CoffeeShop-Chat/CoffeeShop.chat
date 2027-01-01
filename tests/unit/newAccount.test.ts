import { describe, it, expect } from "vitest";
import {
  newAccountHours,
  newAccountMaxNewContactsPerDay,
  isNewAccount,
  containsLink,
  isLocationChange,
} from "../../server/newAccount";

describe("new-account settings", () => {
  it("defaults to 24 hours and 10 new contacts a day", () => {
    expect(newAccountHours(undefined)).toBe(24);
    expect(newAccountMaxNewContactsPerDay(undefined)).toBe(10);
  });

  it("accepts a positive whole number", () => {
    expect(newAccountHours("48")).toBe(48);
    expect(newAccountMaxNewContactsPerDay(" 5 ")).toBe(5);
  });

  it("keeps the default for anything else", () => {
    for (const bad of ["", "abc", "-1", "0", "1.5", "1e3"]) {
      expect(newAccountHours(bad)).toBe(24);
      expect(newAccountMaxNewContactsPerDay(bad)).toBe(10);
    }
  });
});

describe("isNewAccount", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  it("is true inside the window and false after it", () => {
    expect(isNewAccount({ createdAt: new Date("2026-12-16T00:00:00Z") }, now, 24)).toBe(true);
    expect(isNewAccount({ createdAt: new Date("2026-12-15T11:59:00Z") }, now, 24)).toBe(false);
  });
  it("treats a missing creation time as not new (legacy rows)", () => {
    expect(isNewAccount({ createdAt: null }, now, 24)).toBe(false);
  });
});

describe("containsLink", () => {
  it("finds links", () => {
    for (const text of [
      "go to https://example.com now",
      "http://x.y",
      "www.example.org",
      "join t.me/somechannel",
      "WA.ME/123456",
      "visit example.com",
      "cheap-stuff.shop/deal",
      "bit.ly/abc",
      "mysite.io",
      // The same endings, written the way only an address is.
      "t.me/x",
      "https://free.today",
      "free-gift.today",
      "win2.life",
      "login.bank.in",
    ]) {
      expect(containsLink(text), text).toBe(true);
    }
  });

  it("leaves ordinary text alone", () => {
    for (const text of [
      "hello there",
      "e.g. this one",
      "I scored 9.5 out of 10",
      "see you at 5.30",
      "end of sentence.Next one",
      // A missing space before a common short word is not a link.
      "see you.in an hour",
      "Nice.to meet you",
      "ok.me too",
      "great.today was fun",
      "my email is not here",
      "",
    ]) {
      expect(containsLink(text), text).toBe(false);
    }
  });
});

describe("isLocationChange", () => {
  it("ignores a repeat of the same place", () => {
    expect(isLocationChange({ latitude: 23.81, longitude: 90.41 }, { latitude: 23.81, longitude: 90.41 })).toBe(false);
  });
  it("ignores a move under about a kilometre (GPS jitter)", () => {
    expect(isLocationChange({ latitude: 23.81, longitude: 90.41 }, { latitude: 23.815, longitude: 90.412 })).toBe(false);
  });
  it("counts a move of more than a kilometre", () => {
    expect(isLocationChange({ latitude: 23.81, longitude: 90.41 }, { latitude: 23.9, longitude: 90.41 })).toBe(true);
  });
  it("counts gaining or dropping a location", () => {
    expect(isLocationChange({ latitude: null, longitude: null }, { latitude: 23.81, longitude: 90.41 })).toBe(true);
    expect(isLocationChange({ latitude: 23.81, longitude: 90.41 }, { latitude: null, longitude: null })).toBe(true);
  });
  it("does not count staying without a location", () => {
    expect(isLocationChange({ latitude: null, longitude: null }, { latitude: null, longitude: null })).toBe(false);
  });
});
