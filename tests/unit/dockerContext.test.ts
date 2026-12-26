import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

// The image is built on the server with `COPY . .`, so whatever sits in the
// checkout and is not in .dockerignore ends up inside every image, and stays
// in the rollback images after it was deleted from the folder. On 2026-12-26
// that included the backups folder (the nightly database dumps), which the
// backup script writes inside the checkout by default.

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");
const ignored = read(".dockerignore").split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));

describe("the Docker build context", () => {
  it("is still a whole-folder copy, which is why the ignore list matters", () => {
    expect(read("Dockerfile")).toMatch(/^COPY \. \.$/m);
  });

  it("leaves out the database backups", () => {
    expect(ignored).toContain("backups");
  });

  it("leaves out the folder the backup script writes to by default", () => {
    const folder = read("deploy/backup.sh").match(/BACKUP_DIR="\$\{BACKUP_DIR:-\$APP_DIR\/([^}"]+)\}"/)?.[1];
    expect(folder).toBe("backups");
    expect(ignored).toContain(folder);
  });

  it("leaves out local trivia data and private review material", () => {
    expect(ignored).toContain("data");
    expect(ignored).toContain(".moderation-review");
  });

  it("leaves out environment files and git history", () => {
    for (const entry of [".env", ".env.*", ".git"]) expect(ignored, entry).toContain(entry);
  });

  it("needs nothing from the folders it leaves out: no tracked file lives in them", () => {
    for (const folder of ["backups", "data", ".moderation-review"]) {
      expect(fs.existsSync(path.resolve(__dirname, "../..", folder, ".gitkeep")), folder).toBe(false);
    }
    // Nothing the server or the migrate step runs reads from data/.
    for (const file of ["scripts/ensure-trivia-questions.ts", "scripts/guardedDbPush.ts", "server/seedTriviaQuestions.ts"]) {
      const full = path.resolve(__dirname, "../..", file);
      if (fs.existsSync(full)) expect(fs.readFileSync(full, "utf8"), file).not.toMatch(/["'`](\.\/)?data\//);
    }
  });
});
