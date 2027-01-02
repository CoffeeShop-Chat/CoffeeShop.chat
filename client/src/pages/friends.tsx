import { useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, HelpCircle, MessageCircle, Star, Mail, MoreVertical, UserMinus } from "lucide-react";
import { useUser } from "@/contexts/UserContext";
import { cn } from "@/lib/utils";
import { StampAvatar } from "@/components/ui/StampAvatar";
import { Eyebrow, Stamp, PrimaryButton, GhostButton } from "@/components/beans/atoms";
import { friendsApi, type FriendUser } from "@/lib/friendsApi";
import { RemoveFriendDialog } from "@/components/friends/RemoveFriendDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LinkEmailModal } from "@/components/profile/LinkEmailModal";
import { useStartChat } from "@/hooks/useStartChat";
import { starsFromStored } from "@/lib/ratingDisplay";

const FRIENDS_CAP = 500;

// ── read-only star row (averageRating is in the friend payload) ──────────────
function Stars({ rating }: { rating: number }) {
  const filled = Math.round(rating);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating.toFixed(1)} stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          size={11}
          className={cn("shrink-0", i <= filled ? "fill-primary text-primary" : "text-muted-foreground/40")}
        />
      ))}
    </span>
  );
}

function ProMark() {
  return (
    <Stamp tone="crema" className="px-1.5 py-px text-[8.5px]">
      PRO
    </Stamp>
  );
}

// ── Friend row — NO presence dot, NO distance. `action` holds the contextual
//    control (Message, or Accept/Decline). city/country is coarse text only. ──
function FriendRow({ f, action, corner }: { f: FriendUser; action: React.ReactNode; corner?: React.ReactNode }) {
  const place = [f.city, f.country].filter(Boolean).join(", ");
  return (
    <div className={cn("relative flex gap-3 px-3.5 py-3.5", corner ? "items-start" : "items-center")}>
      <StampAvatar seed={f.username} />
      <div className="min-w-0 flex-1">
        <div className={cn("flex items-center gap-2", corner && "min-h-[20px] pr-[34px]")}>
          <span className="truncate font-display text-[17px] leading-none text-foreground">{f.username}</span>
          {f.isPro && <ProMark />}
        </div>
        {/* With the three dots in the corner the name has the whole width, and
            the action stands below it. */}
        <div className={corner ? "flex items-start gap-3" : undefined}>
        <div className={corner ? "min-w-0 flex-1" : undefined}>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Stars rating={starsFromStored(f.averageRating)} />
          <span className="font-mono text-[10px] text-muted-foreground">{starsFromStored(f.averageRating).toFixed(1)}</span>
          {place && (
            <>
              <span className="text-muted-foreground/60">·</span>
              <span className="font-mono text-[10px] text-muted-foreground">{place}</span>
            </>
          )}
        </div>
        {f.interests.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {f.interests.map((t) => (
              <span
                key={t}
                className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] text-foreground"
              >
                {t}
              </span>
            ))}
          </div>
        )}
        </div>
        {corner && <div className="mt-4 flex-none">{action}</div>}
        </div>
      </div>
      {!corner && <div className="flex-none">{action}</div>}
      {corner && <div className="absolute right-0.5 top-0.5">{corner}</div>}
    </div>
  );
}

function RowSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      {[...Array(4)].map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-3.5 py-3.5">
          <div className="h-11 w-11 flex-none animate-pulse rounded-[10px] bg-muted" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-32 animate-pulse rounded bg-muted" />
            <div className="h-2.5 w-48 animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Friends() {
  const [, navigate] = useLocation();
  const { user } = useUser();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"friends" | "requests">("friends");
  const [showLinkEmailModal, setShowLinkEmailModal] = useState(false);
  const [removing, setRemoving] = useState<FriendUser | null>(null);

  // Anonymous users may have friends too (up to 20; server: friendRoutes.ts
  // ANON_FRIENDS_CAP). They see a note suggesting they register to keep them.
  const friendsQuery = useQuery({ queryKey: ["friends"], queryFn: friendsApi.list, enabled: !!user });
  const requestsQuery = useQuery({ queryKey: ["friend-requests"], queryFn: friendsApi.requests, enabled: !!user });

  const friends = friendsQuery.data?.friends ?? [];
  const requests = requestsQuery.data?.requests ?? [];

  // Message a friend — shared with the Active tab and the user action dialog.
  const message = useStartChat();

  // Accept/decline an incoming request — invalidate both surfaces + any open
  // AddFriend controls keyed on that requester.
  function invalidateRequests(userId: string) {
    qc.invalidateQueries({ queryKey: ["friend-requests"] });
    qc.invalidateQueries({ queryKey: ["friends"] });
    qc.invalidateQueries({ queryKey: ["friend-status", userId] });
  }
  const accept = useMutation({
    mutationFn: (userId: string) => friendsApi.accept(userId),
    onSuccess: (_r, userId) => invalidateRequests(userId),
  });
  const decline = useMutation({
    mutationFn: (userId: string) => friendsApi.decline(userId),
    onSuccess: (_r, userId) => invalidateRequests(userId),
  });

  if (!user) return <div className="p-6 text-foreground">Please open the app to see your friends.</div>;

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-md mx-auto px-6 py-6">
        {/* header */}
        <div className="flex items-center justify-between mb-5">
          <GhostButton aria-label="back" className="px-2.5 py-2" onClick={() => navigate("/#profile")}>
            <ArrowLeft size={16} />
          </GhostButton>
          <button
            aria-label="how friends work"
            className="rounded-stamp border border-border px-2.5 py-2 text-muted-foreground hover:text-foreground hover:border-muted-foreground"
          >
            <HelpCircle size={14} />
          </button>
        </div>

        <Eyebrow>your table</Eyebrow>
        <h1 className="font-display text-[34px] leading-none mt-1.5 mb-1.5 text-foreground">Friends</h1>
        <p className="font-mono text-[11px] tracking-[0.04em] text-muted-foreground mb-4">
          mutual · no location or presence shared
        </p>

        {!user.isRegistered && (
          <div className="mb-[18px] rounded-xl border border-dashed border-border px-4 py-3.5">
            <p className="text-sm text-muted-foreground">
              You're anonymous: you can have up to 20 friends, and they live in this sign-in only. Register with an
              email (still anonymous to everyone else) to keep them and add more.
            </p>
            <PrimaryButton className="mt-3" onClick={() => setShowLinkEmailModal(true)}>
              Register
            </PrimaryButton>
          </div>
        )}

        {/* Friends | Requests segmented chips */}
        <div className="flex gap-2 mb-[18px]">
          <button
            onClick={() => setTab("friends")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] transition-colors",
              tab === "friends"
                ? "border-transparent bg-secondary text-secondary-foreground"
                : "border-border text-foreground hover:border-muted-foreground",
            )}
          >
            Friends
            <span className="font-mono text-[11px] opacity-80">{friends.length}</span>
          </button>
          <button
            onClick={() => setTab("requests")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] transition-colors",
              tab === "requests"
                ? "border-transparent bg-secondary text-secondary-foreground"
                : "border-border text-foreground hover:border-muted-foreground",
            )}
          >
            Requests
            {requests.length > 0 && (
              <span
                className={cn(
                  "font-mono text-[11px]",
                  tab === "requests" ? "opacity-80" : "text-primary",
                )}
              >
                {requests.length}
              </span>
            )}
          </button>
        </div>

        {/* ── Friends tab ─────────────────────────────────────────────────── */}
        {tab === "friends" &&
          (friendsQuery.isLoading ? (
            <RowSkeleton />
          ) : friends.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-5 py-10 text-center">
              <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-2xl border border-dashed border-border text-muted-foreground">
                <MessageCircle size={26} />
              </div>
              <div className="mb-2 font-display text-[28px] leading-none text-foreground">No friends yet.</div>
              <p className="mx-auto mb-4 max-w-[280px] text-sm text-muted-foreground">
                Add people you meet — from the Active tab, a chat, or after a duel. Friendships are mutual and private.
              </p>
              <GhostButton className="mx-auto" onClick={() => navigate("/")}>
                See who's around
              </GhostButton>
            </div>
          ) : (
            <>
              <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                {friends.map((f) => (
                  <FriendRow
                    key={f.id}
                    f={f}
                    corner={
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            aria-label={`More options for ${f.username}`}
                            className="grid h-11 w-11 place-items-center rounded-md text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground"
                          >
                            <MoreVertical size={20} />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-[172px]">
                          <DropdownMenuItem className="min-h-[44px]" onClick={() => setRemoving(f)}>
                            <UserMinus className="mr-2 h-4 w-4" />
                            Remove friend
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    }
                    action={
                      <GhostButton
                        className="px-3.5 py-2.5 text-[13px]"
                        disabled={message.isPending}
                        onClick={() => message.mutate(f.id)}
                      >
                        <MessageCircle size={13} /> Message
                      </GhostButton>
                    }
                  />
                ))}
              </div>
              <div className="mt-[18px] flex items-center gap-2.5">
                <span className="h-px flex-1 bg-border" />
                <span className="font-mono text-[10.5px] tracking-[0.1em] text-muted-foreground">
                  {friends.length} of {FRIENDS_CAP} · friends cap
                </span>
                <span className="h-px flex-1 bg-border" />
              </div>
            </>
          ))}

        {/* ── Requests tab ────────────────────────────────────────────────── */}
        {tab === "requests" &&
          (requestsQuery.isLoading ? (
            <RowSkeleton />
          ) : requests.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-5 py-10 text-center">
              <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-2xl border border-dashed border-border text-muted-foreground">
                <Mail size={24} />
              </div>
              <div className="mb-2 font-display text-[28px] leading-none text-foreground">No pending requests.</div>
              <p className="mx-auto max-w-[260px] text-sm text-muted-foreground">
                When someone asks to be your friend, they'll wait for you here.
              </p>
            </div>
          ) : (
            <>
              <p className="mb-3.5 text-[13.5px] leading-relaxed text-muted-foreground">
                People who asked to be your friend. Accepting shares nothing about where you are — just adds them to your
                table.
              </p>
              <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                {requests.map((r) => {
                  const busy = accept.isPending || decline.isPending;
                  return (
                    <FriendRow
                      key={r.id}
                      f={r}
                      action={
                        <div className="flex flex-col gap-1.5">
                          <PrimaryButton
                            className="px-3.5 py-2 text-[13px] min-h-[40px]"
                            disabled={busy}
                            onClick={() => accept.mutate(r.id)}
                          >
                            Accept
                          </PrimaryButton>
                          <GhostButton
                            className="px-3.5 py-2 text-[13px] min-h-[40px]"
                            disabled={busy}
                            onClick={() => decline.mutate(r.id)}
                          >
                            Decline
                          </GhostButton>
                        </div>
                      }
                    />
                  );
                })}
              </div>
            </>
          ))}
      </div>
      {removing && (
        <RemoveFriendDialog userId={removing.id} username={removing.username} onClose={() => setRemoving(null)} />
      )}
      <LinkEmailModal open={showLinkEmailModal} onOpenChange={setShowLinkEmailModal} />
    </div>
  );
}
