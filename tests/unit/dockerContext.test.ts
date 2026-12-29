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

  it("leaves out secrets, keys and dumps in any folder, not only the top one", () => {
    // A pattern without a slash matches the top folder only: `.env.*` did not
    // cover sub/.env.local, and nothing covered a key or a dump one level down.
    for (const entry of [
      "**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/*.p12", "**/*.pfx", "**/*.jks", "**/*.keystore",
      "**/*.age", "**/*.dump", "**/*.sql.gz", "**/*.sql.gz.*", "**/*service-account*.json",
      "**/google-services.json", "**/GoogleService-Info.plist",
    ]) expect(ignored, entry).toContain(entry);
  });

  it("names the key and settings files this project itself tells people to create", () => {
    // .gitignore and .env.example name these; a general pattern such as
    // *service-account*.json does not match any of them.
    for (const entry of [
      "**/firebasecoffeeshopkey.json", "**/*serviceAccount*.json", "**/*firebase-adminsdk*.json",
      "**/*.local.env", "**/geowhisper-review-*.json", "**/geowhisper-bd-*.json",
    ]) expect(ignored, entry).toContain(entry);
  });

  it("has no exception lines: nothing left out is let back in", () => {
    expect(ignored.filter((entry) => entry.startsWith("!"))).toEqual([]);
  });

  it("still takes the SQL and the code the app and the schema step read", () => {
    expect(ignored.some((entry) => /(^|\/)\*\.sql$/.test(entry))).toBe(false);
    for (const entry of ["migrations", "db", "server", "shared", "scripts", "client"]) expect(ignored, entry).not.toContain(entry);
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
