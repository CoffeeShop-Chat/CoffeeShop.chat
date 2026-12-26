// The hashed network address must come out of the PRODUCTION build, not only out
// of the test runner.
//
// On 2026-12-26 production had no hash for any visitor: `import * as ipaddr from
// 'ipaddr.js'` works under tsx and vitest, but the built server is an ES module
// with packages left external, and Node gives such an import of a CommonJS
// package only `default`. `ipaddr.parse` was undefined, the TypeError was caught
// as "invalid address", and every hash was undefined: no sign-up network stored,
// network bans matched nobody, the audit logs carried no network field.
//
// So this test builds the module the way `npm run build` does and runs it in a
// plain Node process.
import { afterAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(__dirname, "../..");
// Inside the repository, so the built file finds `ipaddr.js` in node_modules.
const cacheRoot = path.join(root, "node_modules", ".cache");
let dir: string | undefined;

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function runBuilt(outfile: string, expression: string): unknown {
  const script =
    `const m = await import(${JSON.stringify(pathToFileURL(outfile).href)});` +
    `console.log(JSON.stringify(${expression}));`;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, IP_HASH_SECRET: "test-secret", NODE_ENV: "test" },
    encoding: "utf8",
  });
  return JSON.parse(out.trim().split("\n").pop()!);
}

describe("network address hashing in the production build", () => {
  it("uses the same build settings as `npm run build`", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    for (const flag of ["--platform=node", "--packages=external", "--bundle", "--format=esm"]) {
      expect(pkg.scripts.build).toContain(flag);
    }
  });

  it("hashes addresses and reports that hashing works", async () => {
    mkdirSync(cacheRoot, { recursive: true });
    dir = mkdtempSync(path.join(cacheRoot, "ip-hash-build-"));
    const outfile = path.join(dir, "ipPseudonymization.mjs");
    await build({
      entryPoints: [path.join(root, "server/ipPseudonymization.ts")],
      platform: "node",
      packages: "external",
      bundle: true,
      format: "esm",
      outfile,
      logLevel: "silent",
    });

    const [v4, mapped, v6, withPort, invalid, works] = runBuilt(
      outfile,
      `[m.hashIpAddress("203.0.113.7"), m.hashIpAddress("::ffff:203.0.113.7"),` +
        ` m.hashIpAddress("2001:db8::1"), m.hashIpAddress("203.0.113.7:4431"),` +
        ` m.hashIpAddress("not an address") ?? null, m.ipHashingWorks()]`,
    ) as [string, string, string, string, null, boolean];

    expect(v4).toMatch(/^[a-f0-9]{64}$/);
    expect(mapped).toBe(v4);
    expect(withPort).toBe(v4);
    expect(v6).toMatch(/^[a-f0-9]{64}$/);
    expect(v6).not.toBe(v4);
    expect(invalid).toBeNull();
    expect(works).toBe(true);
  }, 30_000);
});
