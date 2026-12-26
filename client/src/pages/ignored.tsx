import { useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useUser } from "@/contexts/UserContext";
import { StampAvatar } from "@/components/ui/StampAvatar";
import { Eyebrow, GhostButton } from "@/components/beans/atoms";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import {
  IGNORED_QUERY_KEY,
  QUERIES_AFFECTED_BY_IGNORE,
  ignoredPeopleFrom,
  peopleCount,
  withoutPerson,
  type IgnoredPerson,
  type IgnoredResponse,
} from "@/lib/ignoredPeople";

// Ignored people: the only place on the web where an ignore can be lifted.
// Ignoring someone removes them from Active, Chat and the feed, so the menu
// that ignored them can no longer be reached (found 2026-12-26).
// Design: docs/design/2026-12-26-ignored-list-and-sign-out-warning-claude-design-prompt.md

function PersonRow({ person, pending, failed, onStop }: { person: IgnoredPerson; pending: boolean; failed: boolean; onStop: () => void }) {
  return (
    <li className={`flex min-h-[64px] items-center gap-3 py-2.5 ${pending ? "opacity-[0.55]" : ""}`} data-testid={`ignored-row-${person.id}`}>
      <StampAvatar seed={person.username} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-display text-[17px] leading-5 text-foreground">{person.username}</div>
        {failed && (
          <p role="alert" className="mt-0.5 text-[13px] leading-[18px] text-destructive">
            Couldn’t stop ignoring. Try again.
          </p>
        )}
      </div>
      <GhostButton
        className="flex-none whitespace-nowrap px-3.5 py-2 text-sm"
        disabled={pending}
        onClick={onStop}
        data-testid={`button-stop-ignoring-${person.id}`}
      >
        {pending ? "Stopping…" : failed ? "Try again" : "Stop ignoring"}
      </GhostButton>
    </li>
  );
}

function RowSkeleton() {
  return (
    <div role="status" aria-label="Loading ignored people" className="divide-y divide-border border-y border-border">
      {["w-32", "w-24", "w-36"].map((width) => (
        <div key={width} className="flex min-h-[64px] items-center gap-3 py-2.5">
          <div className="h-10 w-10 flex-none animate-pulse rounded-[11px] bg-muted" />
          <div className={`h-3.5 ${width} animate-pulse rounded bg-muted`} />
          <div className="flex-1" />
          <div className="h-11 w-28 flex-none animate-pulse rounded-md bg-muted" />
        </div>
      ))}
    </div>
  );
}

export default function IgnoredPeople() {
  const [, navigate] = useLocation();
  const { user } = useUser();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [pending, setPending] = useState<string[]>([]);
  const [failed, setFailed] = useState<string[]>([]);

  const query = useQuery({
    queryKey: IGNORED_QUERY_KEY,
    queryFn: async () => (await apiRequest("GET", "/api/users/ignored", undefined)).json() as Promise<IgnoredResponse>,
    enabled: !!user,
  });
  const people = ignoredPeopleFrom(query.data);

  const refreshEverywhere = () => {
    for (const key of QUERIES_AFFECTED_BY_IGNORE) queryClient.invalidateQueries({ queryKey: [key] });
  };

  // Undo from the toast: ignore the person again.
  const ignoreAgain = async (person: IgnoredPerson) => {
    try {
      await apiRequest("POST", `/api/users/${person.id}/ignore`, {});
      refreshEverywhere();
    } catch {
      toast({ title: `Couldn’t ignore ${person.username} again`, description: "Try from their menu.", variant: "destructive" });
    }
  };

  // No confirmation: lifting an ignore is easy to reverse (Undo, or ignore again).
  const stopIgnoring = async (person: IgnoredPerson) => {
    setFailed((ids) => ids.filter((id) => id !== person.id));
    setPending((ids) => [...ids, person.id]);
    try {
      await apiRequest("DELETE", `/api/users/${person.id}/ignore`, {});
      queryClient.setQueryData<IgnoredResponse>(IGNORED_QUERY_KEY, (data) => withoutPerson(data, person.id));
      refreshEverywhere();
      toast({
        title: `Stopped ignoring ${person.username}`,
        description: "You can see each other again.",
        action: (
          <ToastAction altText={`Ignore ${person.username} again`} onClick={() => ignoreAgain(person)}>
            Undo
          </ToastAction>
        ),
      });
    } catch {
      setFailed((ids) => [...ids, person.id]);
    } finally {
      setPending((ids) => ids.filter((id) => id !== person.id));
    }
  };

  if (!user) return <div className="p-6 text-foreground">Please open the app to see the people you ignore.</div>;

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-md px-6 py-6">
        <div className="flex items-center gap-3">
          <GhostButton aria-label="Back to Profile" className="flex-none px-3 py-2" onClick={() => navigate("/#profile")}>
            <ArrowLeft size={16} />
          </GhostButton>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <Eyebrow>privacy</Eyebrow>
              {people.length > 0 && <span className="font-mono text-[11px] text-muted-foreground">{peopleCount(people.length)}</span>}
            </div>
            <h1 className="mt-0.5 font-display text-[30px] leading-[34px] text-foreground">Ignored people</h1>
          </div>
        </div>
        <p className="mb-[18px] mt-3.5 text-sm leading-5 text-muted-foreground">
          Stop ignoring someone and you see each other again. A friendship that ended stays ended until one of you
          sends a new request.
        </p>

        {query.isLoading ? (
          <RowSkeleton />
        ) : query.isError ? (
          <div role="alert" className="rounded-xl border border-dashed border-border px-5 py-7 text-center">
            <div className="font-display text-[19px] leading-6 text-foreground">Couldn’t load this list</div>
            <p className="mb-4 mt-1.5 text-sm leading-5 text-muted-foreground">Check your connection and try again.</p>
            <GhostButton className="px-3.5 py-2 text-sm" onClick={() => query.refetch()}>
              Try again
            </GhostButton>
          </div>
        ) : people.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-5 py-7 text-center">
            <div className="font-display text-[19px] leading-6 text-foreground">Nobody ignored</div>
            <p className="mt-1.5 text-sm leading-5 text-muted-foreground">
              When you ignore someone they are listed here, and you can stop ignoring them any time.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {people.map((person) => (
              <PersonRow
                key={person.id}
                person={person}
                pending={pending.includes(person.id)}
                failed={failed.includes(person.id)}
                onStop={() => stopIgnoring(person)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
