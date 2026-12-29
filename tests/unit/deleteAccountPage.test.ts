// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteAccount from "../../client/src/pages/delete-account";
import { isPolicyPage } from "../../client/src/lib/policyPages";

// Google Play asks for a web address where a person can ask for their account to
// be deleted, without the app and without signing in. The Play Console entry
// points at /delete-account: do not rename or remove it.
const text = readFileSync("client/public/DELETE-ACCOUNT.md", "utf8");
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

describe("/delete-account", () => {
  it("shows the way to delete an account, in the app, on the web and by email", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(text)));
    await act(async () => { root.render(createElement(DeleteAccount)); });

    expect(fetch).toHaveBeenCalledWith("/DELETE-ACCOUNT.md");
    const shown = container.textContent ?? "";
    expect(shown).toContain("Delete your account");
    expect(shown).toContain("CoffeeShop.chat");
    expect(shown).toContain("Delete Account");
    expect(shown).toContain("Delete my account");
    expect(shown).toContain("privacy@coffeeshop.chat");
  });

  it("is open to everyone and has a route", () => {
    expect(isPolicyPage("/delete-account")).toBe(true);
    expect(readFileSync("client/src/App.tsx", "utf8")).toContain('path="/delete-account"');
  });

  it("says that reported material is kept, as the Privacy Policy does", () => {
    expect(text).toMatch(/copy of the reported material is kept/);
    expect(text).toContain("**30 days**");
  });
});
