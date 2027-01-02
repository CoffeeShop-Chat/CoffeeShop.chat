import type { Express, RequestHandler } from "express";
import { contactPaused } from "./safetyReview";
import { unlessPaused } from "./incident";
import { storage } from "./storage";
import { sendFriendRequestSchema } from "@shared/schema";
import { isPro } from "./entitlements";
import { getBadgesForUsers, NO_BADGES, type BadgeSet } from "./badges";
import type { User } from "@shared/schema";

const FRIENDS_CAP = 500;
/**
 * Anonymous users may have friends too (since 2026-12-16; before, friends were
 * registered-only and, since everyone joins anonymous, nobody could add one
 * until they linked an email). An anonymous account lives in one sign-in and
 * is lost with it, so it gets a small cap; registering lifts it to FRIENDS_CAP.
 */
export const ANON_FRIENDS_CAP = 20;

function friendsCapFor(user: { isRegistered?: boolean | null }): number {
  return user.isRegistered ? FRIENDS_CAP : ANON_FRIENDS_CAP;
}

function capMessage(user: { isRegistered?: boolean | null }): string {
  return user.isRegistered
    ? "Friends limit reached"
    : `Friends limit reached: anonymous accounts can have ${ANON_FRIENDS_CAP} friends. Register with an email to add more.`;
}

/** Public friend profile: never any location, and (Friends decision) no presence —
 *  so latitude/longitude AND lastActive are omitted. `interests` are public profile
 *  data (already shown in discovery) and are surfaced on friend rows. */
function sanitizeFriendUser(user: User, interests: string[] = [], badges: BadgeSet = NO_BADGES) {
  return {
    id: user.id,
    username: user.username,
    avatarUrl: user.avatarUrl,
    ageRange: user.ageRange,
    gender: user.gender,
    bio: user.bio,
    city: user.city,
    country: user.country,
    averageRating: user.averageRating,
    ratingCount: user.ratingCount,
    isPro: isPro(user),
    interests,
    // Trivia badges: public, carries no location/presence (see badges spec).
    primaryBadge: badges.primaryBadge,
    badgeCount: badges.badgeCount,
  };
}

/** Attach each user's interests for the friend/request list payloads. One interests
 *  query per row (bounded by FRIENDS_CAP=500); acceptable for these cold list
 *  endpoints — swap for a single `WHERE user_id IN (...)` join if it ever gets hot. */
async function withInterests(users: User[]): Promise<ReturnType<typeof sanitizeFriendUser>[]> {
  const badgeMap = await getBadgesForUsers(users.map((u) => u.id));
  return Promise.all(users.map(async (u) =>
    sanitizeFriendUser(u, await storage.getUserInterests(u.id), badgeMap.get(u.id)),
  ));
}

export function registerFriendRoutes(app: Express, deps: {
  authenticateSession: RequestHandler; csrfProtection: RequestHandler;
  apiLimiter: RequestHandler; friendRequestLimiter: RequestHandler;
  /** Tell the other person a request arrived (live event, and a push when their
   *  app is off screen). Called only for a NEW request, never for a
   *  refused one. */
  notifyFriendRequest?: (addresseeId: string, fromUsername: string) => void;
  /** Tell `userId`'s open page to read its friend state with `otherId` again:
   *  after a new request, its acceptance and its withdrawal. Never after a
   *  decline or the end of a friendship: a block ends one too, and the blocked
   *  person must not be told at that moment. */
  notifyFriendsChanged?: (userId: string, otherId: string) => void;
}): void {
  const { authenticateSession, csrfProtection, apiLimiter, friendRequestLimiter } = deps;
  const tellChanged = (userId: string, otherId: string) => {
    try { deps.notifyFriendsChanged?.(userId, otherId); } catch { /* never fails the action */ }
  };

  app.post("/api/friends/requests", authenticateSession, csrfProtection, friendRequestLimiter, unlessPaused("friendRequests"), async (req, res) => {
    try {
      const me = (req as any).user;
      const parsed = sendFriendRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "addresseeId required" });
      const { addresseeId } = parsed.data;
      if (addresseeId === me.id) return res.status(400).json({ message: "Cannot friend yourself" });
      // A restricted account may not reach out to new people (moderation spec §4.2).
      if (await storage.getActiveRestriction(me.id)) {
        return res.status(403).json({ message: "Your account is restricted right now. You can still reply to people who messaged you." });
      }

      const addressee = await storage.getUser(addresseeId);
      if (!addressee || await contactPaused(addresseeId)) return res.status(400).json({ message: "User not found" });

      if (await storage.isUserIgnored(me.id, addresseeId) || await storage.isUserIgnored(addresseeId, me.id)) {
        return res.status(403).json({ message: "Unable to friend this user" });
      }

      const { status, canRequest } = await storage.getFriendState(me.id, addresseeId);
      if (status === "friends") return res.status(409).json({ message: "Already friends" });
      if (status === "pending_out") return res.status(409).json({ message: "Request already sent" });
      if (status === "pending_in") {
        // Auto-accept the reverse pending request. Enforce the cap here too, so this
        // path can't exceed FRIENDS_CAP (parity with the explicit accept endpoint).
        if (await storage.countFriends(me.id) >= friendsCapFor(me)) {
          return res.status(403).json({ message: capMessage(me) });
        }
        const rev = await storage.getDirectedFriendship(addresseeId, me.id);
        if (rev && await storage.acceptFriendRequest(rev.id, me.id)) tellChanged(addresseeId, me.id);
        return res.json({ status: "friends" });
      }

      // Whoever declined or removed the other last is the only one who can ask
      // (founder decision 2027-01-02; before, a repeat was a silent no-op).
      if (!canRequest) {
        return res.status(403).json({ message: `Only ${addressee.username} can send a friend request.` });
      }

      if (await storage.countFriends(me.id) >= friendsCapFor(me)) {
        return res.status(403).json({ message: capMessage(me) });
      }
      if (!await storage.createFriendRequest(me.id, addresseeId)) {
        // Something changed since the state was read a moment ago.
        const now = await storage.getFriendState(me.id, addresseeId);
        return now.status === "none"
          ? res.status(403).json({ message: `Only ${addressee.username} can send a friend request.` })
          : res.status(409).json({ message: "Request already sent" });
      }
      // Friend requests used to arrive without a sign: the other person only
      // found one by opening Discover or Friends (launch test, 2026-12-25).
      try { deps.notifyFriendRequest?.(addresseeId, me.username); } catch { /* never fails the request */ }
      tellChanged(addresseeId, me.id);
      res.json({ status: "pending" });
    } catch (error) {
      console.error("Send friend request error:", error);
      res.status(500).json({ message: "Failed to send request" });
    }
  });

  // `:userId` is the REQUESTER (the other party who sent me the request) — the whole
  // Friends API is keyed by the other user's id (like DELETE /:userId, /status/:userId),
  // so the GET /requests output (requester profiles) drives these directly. We resolve
  // the pending (requester -> me) row, then the addressee+pending claim guard applies.
  app.post("/api/friends/requests/:userId/accept", authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const me = (req as any).user;
      if (await storage.countFriends(me.id) >= friendsCapFor(me)) return res.status(403).json({ message: capMessage(me) });
      const rev = await storage.getDirectedFriendship(req.params.userId, me.id);
      const row = rev && !(await contactPaused(req.params.userId)) ? await storage.acceptFriendRequest(rev.id, me.id) : undefined;
      if (!row) return res.status(404).json({ message: "Request not found" });
      tellChanged(req.params.userId, me.id);
      res.json({ status: "friends" });
    } catch (error) {
      console.error("Accept friend request error:", error);
      res.status(500).json({ message: "Failed to accept" });
    }
  });

  app.post("/api/friends/requests/:userId/decline", authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const me = (req as any).user;
      const rev = await storage.getDirectedFriendship(req.params.userId, me.id);
      const row = rev ? await storage.declineFriendRequest(rev.id, me.id) : undefined;
      if (!row) return res.status(404).json({ message: "Request not found" });
      res.json({ status: "declined" });
    } catch (error) {
      console.error("Decline friend request error:", error);
      res.status(500).json({ message: "Failed to decline" });
    }
  });

  app.delete("/api/friends/:userId", authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const me = (req as any).user;
      const other = req.params.userId;
      if (!await storage.endFriendship(me.id, other)) {
        if (await storage.withdrawFriendRequest(me.id, other)) {
          tellChanged(other, me.id);
        } else {
          // Their open request: dropping it is declining it.
          const incoming = await storage.getDirectedFriendship(other, me.id);
          if (incoming) await storage.declineFriendRequest(incoming.id, me.id);
        }
      }
      res.json({ ok: true });
    } catch (error) {
      console.error("Delete friendship error:", error);
      res.status(500).json({ message: "Failed to remove" });
    }
  });

  app.get("/api/friends", authenticateSession, apiLimiter, async (req, res) => {
    try {
      const me = (req as any).user;
      const friends = await withInterests(await storage.listFriends(me.id));
      res.json({ friends });
    } catch (error) {
      console.error("List friends error:", error);
      res.status(500).json({ message: "Failed to load friends" });
    }
  });

  app.get("/api/friends/requests", authenticateSession, apiLimiter, async (req, res) => {
    try {
      const me = (req as any).user;
      const requests = await withInterests(await storage.listIncomingRequestsPending(me.id));
      res.json({ requests });
    } catch (error) {
      console.error("List friend requests error:", error);
      res.status(500).json({ message: "Failed to load requests" });
    }
  });

  app.get("/api/friends/status/:userId", authenticateSession, apiLimiter, async (req, res) => {
    try {
      const me = (req as any).user;
      res.json(await storage.getFriendState(me.id, req.params.userId));
    } catch (error) {
      console.error("Friend status error:", error);
      res.status(500).json({ message: "Failed to load status" });
    }
  });
}
