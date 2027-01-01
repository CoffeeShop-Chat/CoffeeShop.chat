import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { peopleCount, ignoredPeopleFrom, withoutPerson, refreshAfterIgnore, IGNORED_QUERY_KEY } from "@/lib/ignoredPeople";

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

  it("refreshes every screen that hides ignored people, and nothing else", () => {
    const client = new QueryClient();
    const affected = [
      ["/api/users/ignored"], ["/api/users/active", "gps"], ["/api/conversations"], ["/api/messages/unread/count"],
      ["/api/posts", "local", "me", "v1"], ["comments", "post-1"], ["friends"], ["friend-requests"], ["friend-status", "a1"],
    ];
    const others = [["/api/users/me"], ["/api/messages", "a1"], ["/api/duels"]];
    for (const key of [...affected, ...others]) client.setQueryData(key, {});
    refreshAfterIgnore(client);
    for (const key of affected) expect(client.getQueryState(key)?.isInvalidated, String(key)).toBe(true);
    for (const key of others) expect(client.getQueryState(key)?.isInvalidated, String(key)).toBe(false);
    expect(IGNORED_QUERY_KEY).toEqual(["/api/users/ignored"]);
  });

  // Each menu had its own list of what to refresh, and four of them left
  // "Nobody ignored" on the page until a reload (found 2027-01-01).
  it("every place that ignores or un-ignores someone refreshes through that one helper", () => {
    const files = readdirSync(resolve(__dirname, "../../client/src"), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file)).map((file) => `client/src/${file}`);
    const calls = /apiRequest\(\s*['"](?:POST|DELETE)['"],\s*[`'"]\/api\/users\/(?:ignore|\$\{[^}]+\}\/ignore)[`'"]|blockApplied/;
    const places = files.filter((file) => calls.test(read(file)));
    expect(places.length).toBeGreaterThanOrEqual(7);
    for (const file of places) expect(read(file), file).toMatch(/refreshAfterIgnore\(queryClient\)/);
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
