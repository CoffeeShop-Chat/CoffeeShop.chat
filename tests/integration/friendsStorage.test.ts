import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { storage } from "../../server/storage";

beforeEach(async () => { await resetDb(); });

async function seedUserId(username: string): Promise<string> {
  const [u] = await db.insert(users).values({ username, isRegistered: true }).returning();
  return u.id;
}

describe("friendship storage", () => {
  it("create + getFriendshipBetween is direction-agnostic; getFriendState reflects perspective", async () => {
    const a = await seedUserId("f_a"); const b = await seedUserId("f_b");
    await storage.createFriendRequest(a, b);
    expect((await storage.getFriendshipBetween(a, b))?.status).toBe("pending");
    expect((await storage.getFriendshipBetween(b, a))?.status).toBe("pending");
    expect((await storage.getFriendState(a, b)).status).toBe("pending_out");
    expect((await storage.getFriendState(b, a)).status).toBe("pending_in");
    expect((await storage.getFriendState(a, "00000000-0000-0000-0000-000000000000")).status).toBe("none");
  });

  it("acceptFriendRequest only the addressee + only pending", async () => {
    const a = await seedUserId("acc_a"); const b = await seedUserId("acc_b");
    const req = await storage.createFriendRequest(a, b);
    expect(await storage.acceptFriendRequest(req.id, a)).toBeUndefined();
    const accepted = await storage.acceptFriendRequest(req.id, b);
    expect(accepted?.status).toBe("accepted");
    expect((await storage.getFriendState(a, b)).status).toBe("friends");
    expect((await storage.getFriendState(b, a)).status).toBe("friends");
    expect(await storage.acceptFriendRequest(req.id, b)).toBeUndefined();
    expect(await storage.countFriends(a)).toBe(1);
    expect(await storage.countFriends(b)).toBe(1);
  });

  it("declineFriendRequest tombstones; getFriendState reads declined as 'none'", async () => {
    const a = await seedUserId("dec_a"); const b = await seedUserId("dec_b");
    const req = await storage.createFriendRequest(a, b);
    expect(await storage.declineFriendRequest(req.id, a)).toBeUndefined();
    const declined = await storage.declineFriendRequest(req.id, b);
    expect(declined?.status).toBe("declined");
    expect((await storage.getFriendState(a, b)).status).toBe("none");
    expect((await storage.getFriendState(b, a)).status).toBe("none");
  });

  it("endFriendship ends it from either side, once", async () => {
    const a = await seedUserId("del_a"); const b = await seedUserId("del_b");
    const req = await storage.createFriendRequest(a, b);
    await storage.acceptFriendRequest(req.id, b);
    expect(await storage.endFriendship(b, a)).toBe(true);
    expect(await storage.getFriendshipBetween(a, b)).toMatchObject({ requesterId: a, addresseeId: b, status: "removed" });
    expect(await storage.endFriendship(b, a)).toBe(false);
  });

  it("getFriendState is deterministic with a declined tombstone + a fresh reverse request", async () => {
    const a = await seedUserId("dr_a"); const b = await seedUserId("dr_b");
    const r1 = await storage.createFriendRequest(b, a);
    await storage.declineFriendRequest(r1.id, a);
    await storage.createFriendRequest(a, b);
    expect((await storage.getFriendState(a, b)).status).toBe("pending_out");
    expect((await storage.getFriendState(b, a)).status).toBe("pending_in");
  });

  it("listFriends returns the OTHER user; listIncomingRequestsPending returns the requester", async () => {
    const a = await seedUserId("list_a"); const b = await seedUserId("list_b");
    const req = await storage.createFriendRequest(a, b);
    expect((await storage.listIncomingRequestsPending(b)).map(u => u.id)).toEqual([a]);
    expect(await storage.listIncomingRequestsPending(a)).toEqual([]);
    await storage.acceptFriendRequest(req.id, b);
    expect((await storage.listFriends(a)).map(u => u.id)).toEqual([b]);
    expect((await storage.listFriends(b)).map(u => u.id)).toEqual([a]);
  });
});

describe("ignore breaks friendship (invariant 1)", () => {
  async function seedId(username: string): Promise<string> {
    const [u] = await db.insert(users).values({ username, isRegistered: true }).returning();
    return u.id;
  }
  it("ignoreUser deletes any friendship in either direction", async () => {
    const a = await seedId("ig_a"); const b = await seedId("ig_b");
    const req = await storage.createFriendRequest(a, b);
    await storage.acceptFriendRequest(req.id, b);
    expect((await storage.getFriendState(a, b)).status).toBe("friends");
    await storage.ignoreUser(a, b);
    expect(await storage.getFriendshipBetween(a, b)).toBeUndefined();
    expect((await storage.getFriendState(a, b)).status).toBe("none");
  });
});
