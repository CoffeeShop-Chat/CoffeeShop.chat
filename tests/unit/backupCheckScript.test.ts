import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

// deploy/backup-check.sh tells the operator when the nightly backup did not
// finish. On 2026-11-13 an upload failed and the only trace was a line in a
// log file. The check reads the time deploy/backup.sh notes after each
// complete run and sends one email when it is missing or too old. It runs here
// against a stand-in for curl, which records what it was given and sends nothing.

const SCRIPT = path.resolve(__dirname, "../../deploy/backup-check.sh");
const KEY = "re_made_up_key_that_must_not_leak";

let dir: string;
let bin: string;
let backups: string;

const MAIL = [`RESEND_API_KEY=${KEY}`, "FROM_EMAIL=noreply@example.org", "MODERATION_ALERT_EMAIL=first@example.org, second@example.org"];

function writeEnv(lines: string[]) {
  fs.writeFileSync(path.join(dir, ".env.production"), ["POSTGRES_USER=geowhisper", ...lines].join("\n") + "\n");
}

function run(args: string[] = [], extraEnv: Record<string, string> = {}) {
  return spawnSync("bash", [SCRIPT, ...args], {
    encoding: "utf8",
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, APP_DIR: dir, STUB_LOG: path.join(dir, "calls.log"), ...extraEnv },
  });
}

const read = (name: string) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8") : "");
const calls = () => read("calls.log");
const curlCalls = () => calls().split("\n").filter((line) => line.startsWith("curl "));
const body = () => JSON.parse(read("curl.body")) as { from: string; to: string[]; subject: string; text: string };
const hoursAgo = (hours: number) => `${Math.floor(Date.now() / 1000) - Math.round(hours * 3600)}\n`;
/** Notes a complete run that ended this many hours ago. */
const lastRun = (hours: number) => {
  fs.mkdirSync(backups, { recursive: true });
  fs.writeFileSync(path.join(backups, ".last-success"), hoursAgo(hours));
};
/** Notes a failed run that ended this many hours ago. */
const lastFailure = (hours: number) => {
  fs.mkdirSync(backups, { recursive: true });
  fs.writeFileSync(path.join(backups, ".last-failure"), hoursAgo(hours));
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-check-"));
  bin = path.join(dir, "bin");
  backups = path.join(dir, "backups");
  fs.mkdirSync(bin);
  // curl stand-in: records its arguments, what arrived on standard input, and
  // the file it was told to send.
  fs.writeFileSync(
    path.join(bin, "curl"),
    [
      "#!/bin/bash",
      'echo "curl $*" >> "$STUB_LOG"',
      'cat > "$HOME/curl.stdin"',
      'for a in "$@"; do case "$a" in @*) cp "${a#@}" "$HOME/curl.body"; echo "${a#@}" > "$HOME/curl.bodypath";; esac; done',
      'exit "${FAKE_CURL_EXIT:-0}"',
    ].join("\n") + "\n",
    { mode: 0o755 },
  );
  writeEnv(MAIL);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("deploy/backup-check.sh — a recent complete backup", () => {
  it("says ok and sends nothing", () => {
    lastRun(1);
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/backup check: ok \(last completed backup 1 h ago\)/);
    expect(curlCalls()).toEqual([]);
  });

  it("is quiet right before the nightly run, when last night's backup is almost a day old", () => {
    lastRun(23.9);
    expect(run().status).toBe(0);
    expect(curlCalls()).toEqual([]);
  });

  it("is quiet when a failed run was followed by a complete one", () => {
    lastFailure(5);
    lastRun(1);
    expect(run().status).toBe(0);
    expect(curlCalls()).toEqual([]);
  });

  it("ignores a note of a failed run that it cannot read", () => {
    lastRun(1);
    fs.writeFileSync(path.join(backups, ".last-failure"), "oops\n");
    expect(run().status).toBe(0);
    expect(curlCalls()).toEqual([]);
  });
});

// The check runs half an hour after the nightly backup. After ONE failed
// night the note of the night before is 24 hours and 29 minutes old. The first
// version of this script allowed 26 hours and looked at nothing else, so it
// would have stayed quiet until the second failed night.
describe("deploy/backup-check.sh — one failed night is reported that night", () => {
  it("alerts when the last run failed, however recent the last complete backup is", () => {
    lastRun(24.49);
    lastFailure(0.49);
    const result = run();
    expect(result.status).toBe(1);
    expect(curlCalls()).toHaveLength(1);
    expect(body().text).toContain("The last backup run failed");
    expect(body().text).toContain("The last completed backup is 24 hours old.");
  });

  it("alerts for a failed run even when a backup completed earlier the same day", () => {
    lastRun(9);
    lastFailure(0.5);
    const result = run();
    expect(result.status).toBe(1);
    expect(body().text).toContain("The last backup run failed");
  });

  it("alerts that same night when the run never started: nothing completed in 24 hours", () => {
    lastRun(24.49);
    const result = run();
    expect(result.status).toBe(1);
    expect(body().text).toContain("The last completed backup is 24 hours old (limit: 24).");
  });

  it("alerts when a run failed and no backup has ever completed", () => {
    lastFailure(0.5);
    const result = run();
    expect(result.status).toBe(1);
    expect(body().text).toContain("No completed backup is recorded on the server.");
  });
});

describe("deploy/backup-check.sh — a missed backup", () => {
  it("emails every alert address when no complete backup is recorded at all", () => {
    const result = run();
    expect(result.status).toBe(1);
    expect(curlCalls()).toHaveLength(1);
    expect(curlCalls()[0]).toMatch(/ https:\/\/api\.resend\.com\/emails$/);
    expect(body().to).toEqual(["first@example.org", "second@example.org"]);
    expect(body().from).toBe("CoffeeShop backups <noreply@example.org>");
    expect(body().subject).toBe("CoffeeShop backup problem");
    expect(body().text).toContain("No completed backup is recorded on the server.");
    expect(result.stdout).toContain("backup check: ALERT");
    expect(result.stdout).toContain("backup check: alert sent");
  });

  it("says how old the last complete backup is", () => {
    lastRun(27);
    const result = run();
    expect(result.status).toBe(1);
    expect(body().text).toContain("The last completed backup is 27 hours old (limit: 24).");
  });

  it("treats a note it cannot read as a missed backup", () => {
    fs.mkdirSync(backups);
    fs.writeFileSync(path.join(backups, ".last-success"), "yesterday\n");
    const result = run();
    expect(result.status).toBe(1);
    expect(body().text).toContain("unreadable");
  });

  it("uses BACKUP_ALERT_EMAIL alone when it is set", () => {
    writeEnv([...MAIL, "BACKUP_ALERT_EMAIL=ops@example.org"]);
    run();
    expect(body().to).toEqual(["ops@example.org"]);
  });

  it("takes the limit from BACKUP_MAX_AGE_HOURS", () => {
    lastRun(27);
    expect(run([], { BACKUP_MAX_AGE_HOURS: "48" }).status).toBe(0);
    expect(curlCalls()).toEqual([]);
  });

  it("reads settings that are written in quotes", () => {
    writeEnv([`RESEND_API_KEY="${KEY}"`, "FROM_EMAIL='noreply@example.org'", 'MODERATION_ALERT_EMAIL="first@example.org"']);
    run();
    expect(body().from).toBe("CoffeeShop backups <noreply@example.org>");
    expect(body().to).toEqual(["first@example.org"]);
    expect(read("curl.stdin")).toContain(`Authorization: Bearer ${KEY}"`);
  });
});

describe("deploy/backup-check.sh — the mail key", () => {
  it("reaches curl on standard input and appears nowhere a process list or a log could show it", () => {
    const result = run();
    expect(read("curl.stdin")).toContain(`Authorization: Bearer ${KEY}`);
    expect(calls()).not.toContain(KEY);
    expect(read("curl.body")).not.toContain(KEY);
    expect(result.stdout + result.stderr).not.toContain(KEY);
  });

  it("leaves no message file behind", () => {
    run();
    const sent = read("curl.bodypath").trim();
    expect(sent).not.toBe("");
    expect(fs.existsSync(sent)).toBe(false);
  });
});

describe("deploy/backup-check.sh — when the alert cannot go out", () => {
  it.each(["RESEND_API_KEY", "FROM_EMAIL", "MODERATION_ALERT_EMAIL"])("stops with a clear message when %s is missing, naming settings and no values", (missing) => {
    writeEnv(MAIL.filter((line) => !line.startsWith(`${missing}=`)));
    const result = run();
    expect(result.status).toBe(3);
    expect(curlCalls()).toEqual([]);
    expect(result.stderr).toContain("RESEND_API_KEY");
    expect(result.stderr).toContain("BACKUP_ALERT_EMAIL");
    expect(result.stdout + result.stderr).not.toContain(KEY);
    expect(result.stdout + result.stderr).not.toContain("example.org");
  });

  it("says so, with its own exit code, when the mail service refuses", () => {
    const result = run([], { FAKE_CURL_EXIT: "22" });
    expect(result.status).toBe(4);
    expect(result.stderr).toContain("the alert email could not be sent");
    expect(result.stdout).not.toContain("alert sent");
  });
});

describe("deploy/backup-check.sh --test", () => {
  it("sends a test email even when the backup is fine, and exits 0", () => {
    lastRun(1);
    const result = run(["--test"]);
    expect(result.status).toBe(0);
    expect(curlCalls()).toHaveLength(1);
    expect(body().subject).toBe("CoffeeShop backup alert: test");
    expect(body().text).toContain("This is a test. Nothing is wrong");
  });

  it("still fails when the test email cannot be sent", () => {
    lastRun(1);
    expect(run(["--test"], { FAKE_CURL_EXIT: "22" }).status).toBe(4);
  });
});
