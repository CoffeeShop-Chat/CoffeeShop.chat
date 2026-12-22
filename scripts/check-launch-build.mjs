// Run against the production bundle. CI builds with VITE_GA4_MEASUREMENT_ID set
// to a canary and one unused VITE_ variable, then checks that:
//  - no unexpected build setting is bundled (the unused marker must not appear);
//  - no third-party tracker other than Google Analytics 4 appears anywhere;
//  - Google Analytics appears only in the page's own loader (index.html), never
//    in a JavaScript bundle, so tracking can't arrive in unreviewed code;
//  - the loader really carries the configured ID (GA4 is on by founder decision
//    of 2026-12-16; this catches a silent removal like the one in December).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = "dist/public";
const CANARY_ID = "G-LAUNCHCANARY";
const unexpectedSetting = "UNUSED_LAUNCH_MARKER";
const otherTrackers = [
  "doubleclick.net", "facebook.net", "connect.facebook", "fbq(", "hotjar",
  "clarity.ms", "segment.com", "cdn.segment", "mixpanel", "amplitude.com",
];
const gaHosts = ["googletagmanager.com", "google-analytics.com", "analytics.google.com"];

const files = readdirSync(dir, { recursive: true }).filter(name => /\.(?:html|m?js)$/.test(name));
if (!files.includes("index.html") || !files.some(name => /^assets[\\/]index-.*\.js$/.test(name))) {
  throw new Error("Missing production HTML or entry script. Build the web client first.");
}
for (const name of files) {
  const source = readFileSync(join(dir, name), "utf8");
  if (source.includes(unexpectedSetting)) {
    throw new Error(`An unexpected build setting was bundled into ${name}`);
  }
  const tracker = otherTrackers.find(marker => source.includes(marker));
  if (tracker) {
    throw new Error(`Unexpected third-party tracker (${tracker}) in ${name}`);
  }
  if (name !== "index.html" && gaHosts.some(host => source.includes(host))) {
    throw new Error(`Google Analytics belongs only in the index.html loader, not in ${name}`);
  }
}
const page = readFileSync(join(dir, "index.html"), "utf8");
if (process.env.VITE_GA4_MEASUREMENT_ID === CANARY_ID && !page.includes(CANARY_ID)) {
  throw new Error("The Google Analytics loader does not carry the configured measurement ID");
}
console.log(`Checked ${files.length} built HTML and JavaScript files.`);
