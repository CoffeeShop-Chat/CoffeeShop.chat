import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { moderationNoticeText, noticeReason } from "../../server/moderationNoticeText";
import { serverSentence } from "../../client/src/lib/errorText";
import { commentErrorMessage } from "../../client/src/lib/commentError";
import { signOutDeletesAccount } from "../../client/src/lib/accountCopy";

const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8");

// Findings of the restricted-account check on production, 2026-12-26.

describe("the notice a restricted account receives", () => {
  const text = moderationNoticeText("restrict", "Report: Harassment or bullying");

  it("names everything the restriction blocks, not only messages", () => {
    for (const blocked of ["post", "reply to posts", "friend requests", "duels", "messaged you first"]) {
      expect(text).toContain(blocked);
    }
    expect(text).toContain("72 hours");
  });

  it("gives the reason in plain words", () => {
    expect(text).toContain("after a report (Harassment or bullying)");
    expect(text).not.toContain("Report:");
  });

  it("leaves out the catch-all reason and its form hint", () => {
    const vague = moderationNoticeText("restrict", "Report: Something else (please explain below)");
    expect(vague).not.toMatch(/Something else|please explain|\(\)/);
    expect(vague).toContain("after a report.");
    expect(moderationNoticeText("warn", "Report: Something else (please explain below)")).not.toMatch(/Something else|please explain/);
  });

  it("noticeReason keeps real reasons and drops the catch-all", () => {
    expect(noticeReason("Report: Spam, Something else (please explain below)")).toBe("Spam");
    expect(noticeReason("Report: Something else (please explain below)")).toBe("");
    expect(noticeReason("")).toBe("");
  });

  it("the admin's confirmation says the same", () => {
    const queue = read("client/src/components/admin/ReportQueue.tsx");
    expect(queue).not.toContain("This will restrict messaging for 72 hours for");
    expect(queue).toContain("posting, replies, friend requests, duel challenges and new conversations");
  });
});

describe("what a refused action tells the person", () => {
  const restricted = "Your account is restricted right now. You can still reply to people who messaged you.";

  it("serverSentence drops the status code in front of the server's sentence", () => {
    expect(serverSentence(new Error(`403: ${restricted}`), "fallback")).toBe(restricted);
    expect(serverSentence(new Error(restricted), "fallback")).toBe(restricted);
  });

  it("serverSentence falls back for anything that is not a sentence from the server", () => {
    for (const error of [new Error(""), new Error("500: Internal Server Error"), new Error("403: Forbidden"), new Error("<html>bad gateway</html>"), new Error("x".repeat(300)), "nope", null]) {
      expect(serverSentence(error, "fallback")).toBe("fallback");
    }
  });

  it("a refused reply now says why", () => {
    expect(commentErrorMessage(new Error(`403: ${restricted}`))).toBe(restricted);
  });

  it("posting, friend requests and duel challenges use it", () => {
    expect(read("client/src/components/feed/FeedTab.tsx")).toContain('description: serverSentence(error, "Your post was not published. Try again in a moment.")');
    expect(read("client/src/components/friends/AddFriend.tsx")).toContain('serverSentence(e, "Something went wrong")');
    expect(read("client/src/components/users/ActiveUsersTab.tsx")).toContain("serverSentence(error, 'Could not start the duel. Please try again.')");
  });
});

describe("the chat header", () => {
  it("no longer prints Unknown for an age range or gender that was never given", () => {
    expect(read("client/src/components/chat/ChatWindow.tsx")).not.toMatch(/\|\| 'Unknown'/);
  });
});

describe("signing out of an account with no email", () => {
  it("deletes the account only when the server has said there is no email", () => {
    expect(signOutDeletesAccount({ hasEmail: false })).toBe(true);
    expect(signOutDeletesAccount({ hasEmail: true, emailVerified: false })).toBe(false);
    expect(signOutDeletesAccount({ hasEmail: true, emailVerified: true })).toBe(false);
    // Not loaded yet, or the request failed: never delete on a guess.
    expect(signOutDeletesAccount(undefined)).toBe(false);
    expect(signOutDeletesAccount({})).toBe(false);
  });

  it("the Profile tab asks the server to delete it, with the server-side guard", () => {
    const tab = read("client/src/components/profile/ProfileTab.tsx");
    expect(tab).toContain("'/api/users/me?onlyIfAnonymous=1'");
    expect(tab).toContain("signOutDeletesAccount(emailCredentialData)");
    // After a confirmed deletion the session is already gone: forget it here,
    // and ask the server to sign out only when the account was kept.
    const handler = tab.slice(tab.indexOf("const handleSignOutAnyway"), tab.indexOf("const handleExport"));
    expect(handler).toContain("if (deleted) forgetSession();");
    expect(handler).toContain("else await logout();");
  });
});
