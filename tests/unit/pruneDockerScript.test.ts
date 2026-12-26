import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

// deploy/prune-docker.sh deletes things on the production server. It runs here
// against a stand-in for docker that only records what it is asked to do.
// Why it exists: on 2026-12-26 the server's disk was 78% full of build cache
// and old rollback images, because no deploy step removed either.

const SCRIPT = path.resolve(__dirname, "../../deploy/prune-docker.sh");

let dir: string;
let bin: string;

function run(env: Record<string, string> = {}) {
  return spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, STUB_LOG: path.join(dir, "calls.log"), ...env },
  });
}
const calls = () =>
  fs.existsSync(path.join(dir, "calls.log")) ? fs.readFileSync(path.join(dir, "calls.log"), "utf8").trim().split("\n") : [];

const TAGS = [
  "latest",
  "rollback-20261225-2032",
  "rollback-20261222-0724",
  "rollback-20261225-2106",
  "rollback-20261224-0624",
  "rollback-20261225-1902",
  "keep-me",
  "rollback-oops",
];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "prune-docker-"));
  bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, "docker"),
    `#!/bin/bash
echo "docker $*" >> "$STUB_LOG"
if [ "$1" = "images" ]; then printf '%s\\n' ${TAGS.join(" ")}; fi
if [ "$1" = "builder" ]; then echo "Total reclaimed space: 1GB"; fi
`,
    { mode: 0o755 },
  );
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("deploy/prune-docker.sh", () => {
  it("keeps the three newest rollback images and removes the older ones", () => {
    const res = run();
    expect(res.status).toBe(0);
    const removed = calls().filter((line) => line.startsWith("docker rmi ")).map((line) => line.slice("docker rmi ".length));
    expect(removed.sort()).toEqual(["geowhisper-app:rollback-20261222-0724", "geowhisper-app:rollback-20261224-0624"]);
    expect(res.stdout).toContain("rollback images: kept 3, removed 2");
  });

  it("never removes the current image or a tag that is not a rollback stamp", () => {
    run({ KEEP_ROLLBACKS: "1" });
    const removed = calls().filter((line) => line.startsWith("docker rmi ")).join("\n");
    expect(removed).not.toMatch(/:latest|:keep-me|:rollback-oops/);
    expect(removed).not.toContain("rollback-20261225-2106"); // the newest stays
    expect(calls().filter((line) => line.startsWith("docker rmi ")).length).toBe(4);
  });

  it("clears only build cache older than the keep window, and nothing else of Docker's", () => {
    run({ BUILD_CACHE_KEEP_HOURS: "48" });
    expect(calls()).toContain("docker builder prune -f --filter until=48h");
    const all = calls().join("\n");
    expect(all).not.toMatch(/system prune|volume|image prune|container|compose| -a\b|--all/);
  });

  it("a dry run says what would go and removes nothing", () => {
    const res = run({ DRY_RUN: "1" });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("would remove geowhisper-app:rollback-20261222-0724");
    expect(calls().some((line) => /rmi|builder/.test(line))).toBe(false);
  });

  it("refuses a keep count below one or a value that is not a number", () => {
    for (const env of [{ KEEP_ROLLBACKS: "0" }, { KEEP_ROLLBACKS: "all" }, { BUILD_CACHE_KEEP_HOURS: "1d" }]) {
      const res = run(env);
      expect(res.status).toBe(1);
      expect(calls().some((line) => /rmi|builder/.test(line))).toBe(false);
      fs.rmSync(path.join(dir, "calls.log"), { force: true });
    }
  });

  it("stops if an image cannot be removed, without clearing the cache", () => {
    fs.appendFileSync(path.join(bin, "docker"), 'if [ "$1" = "rmi" ]; then exit 1; fi\n');
    const res = run();
    expect(res.status).not.toBe(0);
    expect(calls().some((line) => line.startsWith("docker builder"))).toBe(false);
  });
});
