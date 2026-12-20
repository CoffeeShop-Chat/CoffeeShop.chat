// Run against the production bundle. CI supplies the two dummy values below
// so a future import of all Vite variables is visible even without live keys.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = "dist/public";
const blocked = [
  "G-LAUNCHCANARY", "UNUSED_LAUNCH_MARKER",
  "googletagmanager.com", "google-analytics.com", "analytics.google.com",
];
const files = readdirSync(dir, { recursive: true }).filter(name => /\.(?:html|m?js)$/.test(name));
if (!files.includes("index.html") || !files.some(name => /^assets[\\/]index-.*\.js$/.test(name))) {
  throw new Error("Missing production HTML or entry script. Build the web client first.");
}
for (const name of files) {
  const source = readFileSync(join(dir, name), "utf8");
  if (blocked.some(marker => source.includes(marker))) {
    throw new Error(`Review analytics or unexpected build settings in ${name}`);
  }
}
console.log(`Checked ${files.length} built HTML and JavaScript files.`);
