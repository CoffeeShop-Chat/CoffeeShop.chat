import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

// deploy/backup.sh is the only copy of production data that leaves the server.
// It runs here against stand-ins for docker, rclone and age, so the test needs
// none of them installed. The stand-in "age" marks its output and records its
// arguments; it encrypts nothing.

const SCRIPT = path.resolve(__dirname, "../../deploy/backup.sh");
const RECIPIENT = "age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";

let dir: string;
let bin: string;
let backups: string;

function stub(name: string, body: string) {
  fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
}

function writeEnv(lines: string[]) {
  fs.writeFileSync(
    path.join(dir, ".env.production"),
    ["POSTGRES_USER=geowhisper", "POSTGRES_PASSWORD=not-used-here", "POSTGRES_DB=geowhisper", ...lines].join("\n") + "\n",
  );
}

function run(extraEnv: Record<string, string> = {}) {
  return spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: dir,
      APP_DIR: dir,
      STUB_LOG: path.join(dir, "calls.log"),
      ...extraEnv,
    },
  });
}

const calls = () =>
  fs.existsSync(path.join(dir, "calls.log")) ? fs.readFileSync(path.join(dir, "calls.log"), "utf8") : "";
const files = () => (fs.existsSync(backups) ? fs.readdirSync(backups).sort() : []);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-script-"));
  bin = path.join(dir, "bin");
  backups = path.join(dir, "backups");
  fs.mkdirSync(bin);
  // pg_dump stand-in: ~4 KB of text that does not compress below the 1 KB floor.
  stub(
    "docker",
    'if [ -n "$FAKE_EMPTY_DUMP" ]; then exit 0; fi\n' +
      'echo "-- PostgreSQL database dump"\n' +
      "head -c 3000 /dev/urandom | base64",
  );
  stub("rclone", 'echo "rclone $*" >> "$STUB_LOG"');
  stub("age", 'echo "age $*" >> "$STUB_LOG"\nprintf "age-encryption.org/v1\\n"\ncat');
  writeEnv([`BACKUP_AGE_RECIPIENT=${RECIPIENT}`]);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("deploy/backup.sh — encryption", () => {
  it("encrypts the dump to the configured recipient and uploads only the encrypted file", () => {
    const result = run();
    expect(result.status).toBe(0);

    const written = files();
    expect(written).toHaveLength(1);
    expect(written[0]).toMatch(/^geowhisper-\d{8}-\d{6}\.sql\.gz\.age$/);
    expect(fs.readFileSync(path.join(backups, written[0]), "utf8")).toMatch(/^age-encryption\.org\/v1\n/);

    expect(calls()).toContain(`age -r ${RECIPIENT}`);
    expect(calls()).toMatch(new RegExp(`rclone copy ${backups}/${written[0]} `));
    expect(result.stdout).toContain("backup complete");
    expect(result.stdout).toContain("encrypted");
  });

  it("refuses to write an unencrypted backup when no recipient is configured", () => {
    writeEnv([]);
    const result = run();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("BACKUP_AGE_RECIPIENT");
    expect(files()).toEqual([]);
    expect(calls()).not.toContain("rclone");
  });

  it("writes a plain dump only on an explicit opt-out, and says so", () => {
    writeEnv(["BACKUP_ALLOW_PLAINTEXT=yes"]);
    const result = run();
    expect(result.status).toBe(0);
    expect(files()).toHaveLength(1);
    expect(files()[0]).toMatch(/\.sql\.gz$/);
    expect(calls()).not.toMatch(/^age /m); // "rclone delete --min-age" is not a call to age
    expect(result.stdout + result.stderr).toMatch(/WARNING.*NOT encrypted/);
  });

  it("stops with a clear message when age is not installed, leaving nothing behind", () => {
    const result = run({ AGE_BIN: "age-is-not-installed-here" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("age-is-not-installed-here");
    expect(files()).toEqual([]);
    expect(calls()).not.toContain("rclone");
  });

  it("does not print the database password", () => {
    const result = run();
    expect(result.stdout + result.stderr).not.toContain("not-used-here");
  });
});

describe("deploy/backup.sh — safety checks that predate encryption", () => {
  it("aborts without uploading when the dump is suspiciously small", () => {
    const result = run({ FAKE_EMPTY_DUMP: "1" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("< 1KB");
    expect(calls()).not.toContain("rclone");
  });

  it("keeps backup files private to the account that runs it", () => {
    run();
    const mode = fs.statSync(path.join(backups, files()[0])).mode & 0o077;
    expect(mode).toBe(0);
  });

  it("prunes old dumps, encrypted or not, and keeps recent ones", () => {
    fs.mkdirSync(backups);
    const old = new Date(Date.now() - 20 * 24 * 3600 * 1000);
    for (const name of ["geowhisper-20260101-000000.sql.gz", "geowhisper-20260102-000000.sql.gz.age"]) {
      fs.writeFileSync(path.join(backups, name), "old");
      fs.utimesSync(path.join(backups, name), old, old);
    }
    fs.writeFileSync(path.join(backups, "geowhisper-29991231-000000.sql.gz.age"), "recent");
    fs.writeFileSync(path.join(backups, "backup.log"), "log");

    const result = run();
    expect(result.status).toBe(0);
    const left = files();
    expect(left).not.toContain("geowhisper-20260101-000000.sql.gz");
    expect(left).not.toContain("geowhisper-20260102-000000.sql.gz.age");
    expect(left).toContain("geowhisper-29991231-000000.sql.gz.age");
    expect(left).toContain("backup.log");
    expect(calls()).toMatch(/rclone delete --min-age 14d /);
  });
});
