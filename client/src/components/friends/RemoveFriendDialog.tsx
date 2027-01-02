import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserMinus } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { friendsApi, friendStatusQuery } from "@/lib/friendsApi";

/**
 * Asks once before a friendship ends: the person who ends it cannot restore it
 * alone. Mount it only while it is open, so a failure is not shown again the
 * next time. The app says the same (mobile/src/utils/removeFriendCopy.ts).
 * Design: docs/design/2027-01-02-remove-friend-claude-design-prompt.md
 */
export function RemoveFriendDialog({ userId, username, onClose }: {
  userId: string;
  username: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const remove = useMutation({
    mutationFn: () => friendsApi.remove(userId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["friend-status", userId] });
      qc.invalidateQueries({ queryKey: ["friends"] });
      toast({ title: `${username} is no longer on your friends list.` });
      onClose();
    },
  });

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !remove.isPending) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {username} as a friend?</AlertDialogTitle>
          <AlertDialogDescription>
            You’ll both disappear from each other’s friends list. They won’t get a notification. Your chat stays. After
            this, only you can send a new friend request.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError && (
          <p role="alert" className="rounded-md border border-destructive px-3 py-2.5 text-[13px] leading-snug text-foreground">
            Couldn’t remove {username}. Check your connection and try again.
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-[44px]" disabled={remove.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="min-h-[44px]"
            disabled={remove.isPending}
            onClick={(e) => {
              // The dialog stays until the server has answered.
              e.preventDefault();
              remove.mutate();
            }}
          >
            {remove.isPending && <Loader2 className="animate-spin" />}
            {remove.isPending ? "Removing…" : "Remove friend"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** "Remove friend" in a person's menu; nothing while the two are not friends. */
export function RemoveFriendItem({ userId, onSelect }: { userId: string; onSelect: () => void }) {
  const { data } = useQuery(friendStatusQuery(userId));
  if (data?.status !== "friends") return null;
  return (
    <DropdownMenuItem
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <UserMinus className="mr-2 h-4 w-4" />
      Remove friend
    </DropdownMenuItem>
  );
}
