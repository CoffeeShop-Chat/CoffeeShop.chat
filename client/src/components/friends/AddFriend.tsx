import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, UserPlus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { Stamp, PrimaryButton, GhostButton } from "@/components/beans/atoms";
import { friendsApi, friendStatusQuery, type FriendStatus, type FriendUser } from "@/lib/friendsApi";
import { serverSentence } from "@/lib/errorText";

// Mirrors the server's FRIENDS_CAP (server/friendRoutes.ts). When the current
// user is at this many friends, sending a new request is refused (403), so the
// `none` affordance shows a disabled state with a note instead.
const FRIENDS_CAP = 500;

// ─────────────────────────────────────────────────────────────────────────────
// AddFriend — one inline control reflecting GET /api/friends/status/:userId.
// Four states (none · pending_out · pending_in · friends) per the Café Quotidien
// "add-friend affordance" mockup. Carries NO location or presence — it's a pure
// relationship control. Degrades gracefully (renders nothing) while the status
// is loading or on error / 403 (anonymous / ignored either direction).
// ─────────────────────────────────────────────────────────────────────────────

interface AddFriendProps {
  userId: string;
  /** Their name, for the line under a button that cannot be used. */
  username?: string;
  size?: "sm" | "default";
}

export function AddFriend({ userId, username, size = "default" }: AddFriendProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const sm = size === "sm";
  // sm trims horizontal padding for tight row contexts; min-height keeps a ≥40px
  // hit target either way (PrimaryButton/GhostButton carry min-h-[44px]).
  const pad = sm ? "px-3 py-2 text-[12.5px]" : "px-3.5 py-2.5 text-[13px]";

  const {
    data,
    isLoading,
    isError,
  } = useQuery(friendStatusQuery(userId));

  // After any action, refresh this control plus the list/requests surfaces.
  function invalidate() {
    qc.invalidateQueries({ queryKey: ["friend-status", userId] });
    qc.invalidateQueries({ queryKey: ["friends"] });
    qc.invalidateQueries({ queryKey: ["friend-requests"] });
  }

  // Surface server refusals instead of failing silently — e.g. "Register to add
  // friends" (friends are registered-only on both ends, server/friendRoutes.ts),
  // an ignore-either-direction block, or the friends-cap 403.
  const onError = (e: unknown) =>
    toast({
      title: serverSentence(e, "Something went wrong"),
      variant: "destructive",
    });

  const send = useMutation({
    mutationFn: () => friendsApi.send(userId),
    onSuccess: invalidate,
    // A refusal can mean that the other person has declined or removed this one
    // since the state was read.
    onError: (e) => { invalidate(); onError(e); },
  });
  const accept = useMutation({ mutationFn: () => friendsApi.accept(userId), onSuccess: invalidate, onError });
  const decline = useMutation({ mutationFn: () => friendsApi.decline(userId), onSuccess: invalidate, onError });
  const remove = useMutation({ mutationFn: () => friendsApi.remove(userId), onSuccess: invalidate, onError });

  // Graceful degrade — no skeleton, just render nothing until we know the state.
  if (isLoading || isError || !data) return null;

  const busy = send.isPending || accept.isPending || decline.isPending || remove.isPending;
  const status: FriendStatus = data.status;

  // Read the current user's own friends count from the shared cache (populated
  // by the Friends page). When already loaded and at the cap, sending a request
  // would 403 — so the `none` affordance disables with a note. When the cache is
  // cold (other contexts), `atCap` is false and behaviour is unchanged (no new
  // fetch is invented just to know the count).
  const friendsData = qc.getQueryData<{ friends: FriendUser[] }>(["friends"]);
  const atCap = friendsData != null && friendsData.friends.length >= FRIENDS_CAP;

  switch (status) {
    case "none":
      if (data.canRequest === false) {
        const why = `Only ${username || "they"} can send a request.`;
        return (
          <div className="flex flex-col items-start gap-1.5">
            <GhostButton className={cn("min-h-[40px] bg-card text-muted-foreground disabled:opacity-100", pad)} disabled title={why}>
              <UserPlus size={13} /> Add friend
            </GhostButton>
            <span className="text-xs text-muted-foreground">{why}</span>
          </div>
        );
      }
      if (atCap) {
        return (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-stamp border border-border text-muted-foreground opacity-50 pointer-events-none",
              pad,
            )}
          >
            <Check size={13} /> Friends list full ({FRIENDS_CAP})
          </span>
        );
      }
      return (
        <GhostButton
          className={cn("min-h-[40px]", pad)}
          disabled={busy}
          onClick={() => send.mutate()}
        >
          <UserPlus size={13} /> Add friend
        </GhostButton>
      );

    case "pending_out":
      return (
        <div className="inline-flex items-center gap-1.5">
          <Stamp className={sm ? "px-2 py-1" : "px-2.5 py-1.5"}>Requested</Stamp>
          <button
            type="button"
            aria-label="cancel request"
            disabled={busy}
            onClick={() => remove.mutate()}
            className="grid place-items-center min-h-[40px] min-w-[40px] rounded-stamp border border-border text-muted-foreground hover:text-foreground hover:border-muted-foreground disabled:opacity-50 disabled:pointer-events-none"
          >
            <X size={12} />
          </button>
        </div>
      );

    case "pending_in":
      return (
        <div className="inline-flex items-center gap-1.5">
          <PrimaryButton
            className={cn("min-h-[40px]", pad)}
            disabled={busy}
            onClick={() => accept.mutate()}
          >
            Accept
          </PrimaryButton>
          <GhostButton
            className={cn("min-h-[40px]", pad)}
            disabled={busy}
            onClick={() => decline.mutate()}
          >
            Decline
          </GhostButton>
        </div>
      );

    case "friends":
      // Quiet confirmed — never a loud CTA.
      return (
        <Stamp tone="crema" className={sm ? "px-2.5 py-1" : "px-3 py-1.5"}>
          <Check size={12} className="mr-1" /> Friends
        </Stamp>
      );

    default:
      return null;
  }
}
