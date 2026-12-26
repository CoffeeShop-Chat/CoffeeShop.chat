import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { peopleCount, ignoredPeopleFrom, withoutPerson, QUERIES_AFFECTED_BY_IGNORE, IGNORED_QUERY_KEY } from "@/lib/ignoredPeople";

const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8");

// The web had no way to lift an ignore: the ignored person left every screen
// that carried the menu (found 2026-12-26).

describe("Ignored people (web)", () => {
  const a = { id: "a1", username: "BraveFinch71", avatarUrl: null };
  const b = { id: "b2", username: "QuietHeron12", avatarUrl: null };

  it("counts in people, never users", () => {
    expect(peopleCount(1)).toBe("1 person");
    expect(peopleCount(3)).toBe("3 people");
    expect(peopleCount(0)).toBe("0 people");
  });

  it("lists the names the server sent", () => {
    expect(ignoredPeopleFrom({ ignoredUserIds: ["a1", "b2"], ignoredUsers: [a, b] })).toEqual([a, b]);
    expect(ignoredPeopleFrom(undefined)).toEqual([]);
  });

  it("still lists someone when an older server sends ids only", () => {
    const [person] = ignoredPeopleFrom({ ignoredUserIds: ["0123456789abcdef"] });
    expect(person.id).toBe("0123456789abcdef");
    expect(person.username).toBe("Ignored person · 01234567");
  });

  it("takes one person out of the cached reply, in both lists", () => {
    expect(withoutPerson({ ignoredUserIds: ["a1", "b2"], ignoredUsers: [a, b] }, "a1")).toEqual({ ignoredUserIds: ["b2"], ignoredUsers: [b] });
    expect(withoutPerson({ ignoredUserIds: ["a1"] }, "a1")).toEqual({ ignoredUserIds: [] });
    expect(withoutPerson(undefined, "a1")).toBeUndefined();
  });

  it("refreshes every screen that hides ignored people", () => {
    for (const key of ["/api/users/ignored", "/api/users/active", "/api/conversations", "/api/posts", "friend-status"]) {
      expect(QUERIES_AFFECTED_BY_IGNORE).toContain(key);
    }
    expect(IGNORED_QUERY_KEY).toEqual(["/api/users/ignored"]);
  });

  it("is reachable: a route, and a row in Profile", () => {
    expect(read("client/src/App.tsx")).toContain('<Route path="/ignored" component={IgnoredPeople} />');
    const profile = read("client/src/components/profile/ProfileTab.tsx");
    expect(profile).toContain("setLocation('/ignored')");
    expect(profile).toContain("Ignored people");
  });

  it("lifts an ignore without a confirmation and offers Undo", () => {
    const page = read("client/src/pages/ignored.tsx");
    expect(page).toContain("apiRequest(\"DELETE\", `/api/users/${person.id}/ignore`");
    expect(page).toContain("Undo");
    expect(page).toContain("apiRequest(\"POST\", `/api/users/${person.id}/ignore`");
    expect(page).not.toMatch(/window\.confirm|AlertDialog/);
  });
});
