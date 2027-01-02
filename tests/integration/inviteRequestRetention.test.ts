import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { resetDb, db } from "../helpers/testDb";
import { inviteCodes, inviteRequests } from "@shared/schema";
import {
  approveInviteRequest,
  createInviteRequest,
  denyInviteRequest,
  purgeDecidedInviteRequests,
  startInviteRequestCleanup,
} from "../../server/inviteRequests";
import { isCodeValid } from "../../server/inviteCodes";

// The Privacy Policy promises that an invitation request is deleted 90 days
// after the decision. The requester often has no account, so nothing else
// removes their email address.

const DAY = 24 * 3600 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

async function addRequest(email: string) {
  await createInviteRequest(email, "hi");
  const [row] = await db.select().from(inviteRequests).where(eq(inviteRequests.email, email));
  return row.id;
}

async function decidedAt(id: string, when: Date) {
  await db.update(inviteRequests).set({ reviewedAt: when }).where(eq(inviteRequests.id, id));
}

const emailsLeft = async () => (await db.select({ email: inviteRequests.email }).from(inviteRequests)).map((r) => r.email).sort();

beforeEach(resetDb);

describe("purgeDecidedInviteRequests", () => {
  it("deletes denied and approved requests decided more than 90 days ago", async () => {
    const denied = await addRequest("denied@example.com");
    await denyInviteRequest(denied);
    await decidedAt(denied, daysAgo(91));
    const approved = await addRequest("approved@example.com");
    await approveInviteRequest(approved);
    await decidedAt(approved, daysAgo(91));

    expect(await purgeDecidedInviteRequests()).toBe(2);
    expect(await emailsLeft()).toEqual([]);
  });

  it("keeps a request decided less than 90 days ago, however old the request is", async () => {
    const id = await addRequest("recent@example.com");
    await denyInviteRequest(id);
    await decidedAt(id, daysAgo(89));
    await db.update(inviteRequests).set({ createdAt: daysAgo(400) }).where(eq(inviteRequests.id, id));

    expect(await purgeDecidedInviteRequests()).toBe(0);
    expect(await emailsLeft()).toEqual(["recent@example.com"]);
  });

  it("keeps a request nobody has decided on", async () => {
    const id = await addRequest("waiting@example.com");
    await db.update(inviteRequests).set({ createdAt: daysAgo(400) }).where(eq(inviteRequests.id, id));

    expect(await purgeDecidedInviteRequests()).toBe(0);
    expect(await emailsLeft()).toEqual(["waiting@example.com"]);
  });

  it("leaves the invitation code working and frees the email for a new request", async () => {
    const id = await addRequest("approved@example.com");
    const result = await approveInviteRequest(id);
    if (result.outcome !== "approved") throw new Error("not approved");
    await decidedAt(id, daysAgo(91));

    await purgeDecidedInviteRequests();

    expect(await isCodeValid(result.code)).toBe(true);
    expect(await db.select().from(inviteCodes)).toHaveLength(1);
    expect(await createInviteRequest("approved@example.com")).toBe("created");
  });
});

describe("startInviteRequestCleanup", () => {
  afterEach(() => vi.restoreAllMocks());

  it("runs at once, not only after a day without a restart, and logs no address", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const id = await addRequest("denied@example.com");
    await denyInviteRequest(id);
    await decidedAt(id, daysAgo(91));

    startInviteRequestCleanup();

    await vi.waitFor(async () => expect(await emailsLeft()).toEqual([]));
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("Deleted 1 old invitation request(s)"));
    expect(JSON.stringify(log.mock.calls)).not.toContain("denied@example.com");
  });

  it("is started by the server", () => {
    const index = readFileSync(resolve(__dirname, "../../server/index.ts"), "utf8");
    expect(index).toMatch(/^\s*startInviteRequestCleanup\(\);$/m);
  });
});
