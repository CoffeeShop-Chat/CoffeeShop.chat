import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  adminPanelPath,
  adminPanelStartupLine,
  isAdminPanelRequest,
  withAdminPanelPath,
} from "../../server/adminPanelPath";
import { DEFAULT_ADMIN_PANEL_PATH } from "@shared/adminPanelPath";
import { readAdminPanelPath, adminPanelUrl } from "@/lib/adminPanelPath";

// The admin panel's address is a server setting (ADMIN_PANEL_PATH). It must not
// be readable from anything every visitor receives: the client bundle, the page
// served at other addresses, or robots.txt.

describe("adminPanelPath — reading ADMIN_PANEL_PATH", () => {
  it("defaults to /admin when unset or blank", () => {
    expect(DEFAULT_ADMIN_PANEL_PATH).toBe("/admin");
    expect(adminPanelPath(undefined)).toBe("/admin");
    expect(adminPanelPath("")).toBe("/admin");
    expect(adminPanelPath("   ")).toBe("/admin");
  });

  it("accepts a single path segment", () => {
    expect(adminPanelPath("/staff-door_7")).toBe("/staff-door_7");
  });

  it("forgives a missing leading slash, a trailing slash and surrounding spaces", () => {
    expect(adminPanelPath("staff-door")).toBe("/staff-door");
    expect(adminPanelPath("/staff-door/")).toBe("/staff-door");
    expect(adminPanelPath("  /staff-door  ")).toBe("/staff-door");
  });

  it.each([
    "/two/segments",
    "/has space",
    "/../etc",
    "/",
    "/semi;colon",
    "/quote\"",
    "/" + "a".repeat(65),
  ])("falls back to the default for %j", (raw) => {
    expect(adminPanelPath(raw)).toBe("/admin");
  });

  it.each(["/api", "/ws", "/assets", "/API"])(
    "refuses %s, which the server already uses for something else",
    (raw) => {
      expect(adminPanelPath(raw)).toBe("/admin");
    },
  );
});

describe("adminPanelStartupLine", () => {
  it("names the default path when nothing is set", () => {
    expect(adminPanelStartupLine(undefined)).toBe("Admin panel: default address /admin");
  });

  it("does not print a custom path", () => {
    const line = adminPanelStartupLine("/staff-door");
    expect(line).toBe("Admin panel: custom address set (ADMIN_PANEL_PATH)");
    expect(line).not.toContain("staff-door");
  });

  it("flags a value that was ignored, without printing it", () => {
    const line = adminPanelStartupLine("/two/segments");
    expect(line).toContain("IGNORED");
    expect(line).toContain("/admin");
    expect(line).not.toContain("segments");
  });
});

describe("isAdminPanelRequest", () => {
  it("matches the panel address and everything under it", () => {
    expect(isAdminPanelRequest("/staff", "/staff")).toBe(true);
    expect(isAdminPanelRequest("/staff/", "/staff")).toBe(true);
    expect(isAdminPanelRequest("/staff/login", "/staff")).toBe(true);
    expect(isAdminPanelRequest("/staff/reset-password/tok123", "/staff")).toBe(true);
  });

  it("ignores the query string", () => {
    expect(isAdminPanelRequest("/staff?changePassword=required", "/staff")).toBe(true);
    expect(isAdminPanelRequest("/?next=/staff", "/staff")).toBe(false);
  });

  it("does not match other addresses, including ones that merely start the same", () => {
    expect(isAdminPanelRequest("/", "/staff")).toBe(false);
    expect(isAdminPanelRequest("/staffroom", "/staff")).toBe(false);
    expect(isAdminPanelRequest("/friends", "/staff")).toBe(false);
    expect(isAdminPanelRequest("/x/staff", "/staff")).toBe(false);
  });
});

describe("withAdminPanelPath — the page served at the panel address", () => {
  const page =
    '<!DOCTYPE html><html><head><meta name="robots" content="index, follow" /><title>t</title></head><body><div id="root"></div></body></html>';

  it("tells the client the panel address", () => {
    expect(withAdminPanelPath(page, "/staff")).toContain(
      '<meta name="admin-panel-path" content="/staff">',
    );
  });

  it("asks search engines not to index the page", () => {
    const html = withAdminPanelPath(page, "/staff");
    expect(html).toContain('content="noindex, nofollow"');
    expect(html).not.toContain("index, follow\"");
  });

  it("keeps the rest of the page", () => {
    const html = withAdminPanelPath(page, "/staff");
    expect(html).toContain("<title>t</title>");
    expect(html).toContain('<div id="root"></div>');
  });
});

describe("client — readAdminPanelPath", () => {
  const docWith = (content: string | null) =>
    ({
      querySelector: (selector: string) =>
        selector === 'meta[name="admin-panel-path"]' && content !== null
          ? { getAttribute: (name: string) => (name === "content" ? content : null) }
          : null,
    }) as unknown as Document;

  it("returns the address the server put in the page", () => {
    expect(readAdminPanelPath(docWith("/staff"))).toBe("/staff");
  });

  it("returns null on every other page, so no admin route exists there", () => {
    expect(readAdminPanelPath(docWith(null))).toBeNull();
  });

  it("returns null for a value that is not a plain path segment", () => {
    expect(readAdminPanelPath(docWith("/a/b"))).toBeNull();
    expect(readAdminPanelPath(docWith("javascript:alert(1)"))).toBeNull();
    expect(readAdminPanelPath(docWith(""))).toBeNull();
  });

  it("builds addresses under the panel", () => {
    expect(adminPanelUrl("/login", "/staff")).toBe("/staff/login");
    expect(adminPanelUrl("", "/staff")).toBe("/staff");
  });

  it("falls back to the home page when there is no panel address", () => {
    expect(adminPanelUrl("/login", null)).toBe("/");
  });
});

describe("nothing every visitor receives names the panel address", () => {
  const root = path.resolve(__dirname, "../..");
  const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

  it("robots.txt does not list it", () => {
    const robots = read("client/public/robots.txt");
    expect(robots).not.toMatch(/panel/i);
    expect(robots).not.toMatch(/admin/i);
  });

  it("the client router does not hardcode it", () => {
    const app = read("client/src/App.tsx");
    expect(app).not.toMatch(/path="\/panel-/);
    expect(app).not.toMatch(/path="\/admin/);
  });

  it("shared constants (bundled into the client) do not carry it", () => {
    expect(read("shared/constants.ts")).not.toMatch(/ADMIN_PANEL_PATH/);
  });
});
