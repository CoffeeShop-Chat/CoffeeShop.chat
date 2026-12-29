import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { postRemovalEmailText, postedAtText } from "../../server/postRemovalEmailText";
import { notifyPostRemoved, type PostRemovalNoticeDeps } from "../../server/postRemovalEmail";

// An author was not told when a moderator removed their post (found
// 2026-12-26). Founder decision 2026-12-27: tell them by email, and only if
// they are registered.

const postedAt = new Date("2026-12-26T08:35:00Z");

describe("the words of the post-removal email", () => {
  it("says which post by when it was posted, in UTC", () => {
    expect(postedAtText(postedAt)).toBe("26 December 2026, 08:35 UTC");
    const { subject, text } = postRemovalEmailText({ postedAt, site: "coffeeshop.chat" });
    expect(subject).toBe("A post of yours was removed on coffeeshop.chat");
    expect(text).toContain("A moderator on coffeeshop.chat removed the post you published on 26 December 2026, 08:35 UTC.");
  });

  it("gives the report's reasons in plain words, without the catch-all label", () => {
    const { text } = postRemovalEmailText({ postedAt, site: "x.org", reasons: ["Spam or unwanted advertising", "Something else (please explain below)"] });
    expect(text).toContain("It was reported for: Spam or unwanted advertising.");
    expect(text).not.toMatch(/Something else|please explain/);
  });

  it("falls back to the community rules when there is no usable reason", () => {
    for (const reasons of [undefined, [], ["Something else (please explain below)"]]) {
      expect(postRemovalEmailText({ postedAt, site: "x.org", reasons }).text).toContain("It did not follow the community rules in the Terms of Service.");
    }
  });

  it("names the operator's contact when there is one, and always the in-app way", () => {
    expect(postRemovalEmailText({ postedAt, site: "x.org", contact: "appeals@x.org" }).text).toContain("write to appeals@x.org or use Help & Support in the app.");
    expect(postRemovalEmailText({ postedAt, site: "x.org", contact: null }).text).toContain("If you think this was a mistake, use Help & Support in the app.");
  });

  it("still reads as a sentence when the posting time is unknown", () => {
    expect(postRemovalEmailText({ postedAt: null, site: "x.org" }).text).toContain("removed one of your posts.");
  });
});

describe("who is told", () => {
  const deps = (over: Partial<PostRemovalNoticeDeps> = {}): PostRemovalNoticeDeps & { send: ReturnType<typeof vi.fn> } => ({
    emailConfigured: () => true,
    getCredential: async () => ({ email: "author@example.com", emailVerified: true }),
    getContact: async () => null,
    send: vi.fn(async () => true),
    site: () => "coffeeshop.chat",
    ...over,
  }) as any;

  it("a registered author with a verified email gets one email", async () => {
    const d = deps();
    expect(await notifyPostRemoved({ userId: "u1", postedAt }, d)).toBe("sent");
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.send.mock.calls[0][0]).toBe("author@example.com");
  });

  it("an anonymous author is not told: there is no address", async () => {
    const d = deps({ getCredential: async () => undefined });
    expect(await notifyPostRemoved({ userId: "u1", postedAt }, d)).toBe("no-verified-email");
    expect(d.send).not.toHaveBeenCalled();
  });

  it("an unverified address is never written to: it may be somebody else's", async () => {
    for (const emailVerified of [false, null, undefined]) {
      const d = deps({ getCredential: async () => ({ email: "maybe@example.com", emailVerified }) });
      expect(await notifyPostRemoved({ userId: "u1", postedAt }, d)).toBe("no-verified-email");
      expect(d.send).not.toHaveBeenCalled();
    }
  });

  it("does nothing on a server without email", async () => {
    const d = deps({ emailConfigured: () => false });
    expect(await notifyPostRemoved({ userId: "u1", postedAt }, d)).toBe("email-off");
    expect(d.send).not.toHaveBeenCalled();
  });

  it("never throws: a mail fault must not undo a moderator's decision", async () => {
    expect(await notifyPostRemoved({ userId: "u1", postedAt }, deps({ send: vi.fn(async () => false) }))).toBe("failed");
    expect(await notifyPostRemoved({ userId: "u1", postedAt }, deps({ getCredential: async () => { throw new Error("db down"); } }))).toBe("failed");
    expect(await notifyPostRemoved({ userId: "u1", postedAt }, deps({ getContact: async () => { throw new Error("db down"); } }))).toBe("sent");
  });
});

describe("the Privacy Policy", () => {
  it("names this use of the optional email, and the version it replaced is archived", () => {
    const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8");
    expect(read("client/public/PRIVACY.md")).toContain("we also email you when a moderator removes one of your posts");
    expect(read("client/public/legal/archive/PRIVACY-beta-1.3.5_2027-01-01.md")).not.toContain("moderator removes one of your posts");
    expect(read("client/public/legal/archive/index.md")).toContain("/legal/archive/PRIVACY-beta-1.3.5_2027-01-01.md");
  });
});
