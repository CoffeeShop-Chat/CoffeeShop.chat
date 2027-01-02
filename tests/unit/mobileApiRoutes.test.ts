import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// The app's sign-in screen posted to /api/login, a route no server ever had, and
// nothing noticed: the app's own tests mock the network. This compares every
// address the app calls with the routes the server registers.
const root = path.resolve(__dirname, "../..");
const sources = (dir: string) =>
  readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => ({ file: path.join(dir, f), text: readFileSync(path.join(root, dir, f), "utf8") }));

const routes = sources("server").flatMap(({ text }) =>
  [...text.matchAll(/\.(get|post|put|patch|delete)\(\s*['"`](\/api\/[^'"`]+)['"`]/g)].map((m) => ({
    method: m[1],
    pattern: new RegExp(`^${m[2].replace(/:\w+(\([^)]*\))?/g, "[^/]+")}$`),
  })),
);

const calls = sources("mobile/src").flatMap(({ file, text }) =>
  [...text.matchAll(/apiClient\s*\.(get|post|put|patch|delete)(?:<[^()]*?>)?\(\s*['"`](\/api\/[^'"`?]+)/g)].map((m) => ({
    file,
    method: m[1],
    address: m[2].replace(/\$\{[^}]*\}/g, "x"),
  })),
);

describe("addresses the mobile app calls", () => {
  it("finds both sides", () => {
    expect(routes.length).toBeGreaterThan(100);
    expect(calls.length).toBeGreaterThan(30);
  });

  it("all exist on the server", () => {
    const missing = calls.filter((c) => !routes.some((r) => r.method === c.method && r.pattern.test(c.address)));
    expect(missing).toEqual([]);
  });
});
