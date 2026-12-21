import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Monitor, RefreshCw, ShieldAlert } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import type { SignInAlert } from "@shared/adminSecurity";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Card } from "../ui/card";

const path = "/api/admin/sign-in-alerts";
const fresh = {
  retry: false,
  gcTime: 0,
  staleTime: 0,
  refetchInterval: 30000,
} as const;
const when = (value: string) => new Date(value).toLocaleString();
type Outcome = NonNullable<SignInAlert["outcome"]>;
const labels = { expected: "Expected", concern: "Concern flagged" };

export function SignInCount() {
  const q = useQuery<{ total: number }>({
    ...fresh,
    queryKey: [path, "count"],
    queryFn: async () => (await apiRequest("GET", path + "/count")).json(),
  });
  return (
    <span aria-live="polite">
      {q.data?.total ? (
        <span className="ml-1.5 rounded-md bg-destructive px-1.5 text-xs text-destructive-foreground">
          {q.data.total}
        </span>
      ) : q.isError ? (
        " · unavailable"
      ) : null}
    </span>
  );
}

function Review({
  item,
  done,
  cancel,
}: {
  item: SignInAlert;
  done: (value: Outcome) => void;
  cancel: () => void;
}) {
  const [outcome, choose] = useState<Outcome>();
  const [code, setCode] = useState("");
  const [confirmed, confirm] = useState(false);
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: async (value: Outcome) => {
      await apiRequest("POST", path + "/" + item.id + "/review", {
        outcome: value,
        code,
        confirmed,
      });
      return value;
    },
    onSuccess: (value) => {
      done(value);
      void queryClient.invalidateQueries({ queryKey: [path] });
    },
    onError: () => setCode(""),
  });
  return (
    <form
      className="mt-4 space-y-3 border-t pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (outcome && confirmed && code.length === 6 && !save.isPending)
          save.mutate(outcome);
      }}
    >
      <fieldset className="space-y-3" disabled={save.isPending}>
        <legend className="font-medium">Did you confirm this sign-in?</legend>
        {(["expected", "concern"] as const).map((value) => (
          <label key={value} className="flex items-start gap-2">
            <input
              type="radio"
              name="outcome"
              className="mt-1"
              checked={outcome === value}
              onChange={() => {
                choose(value);
                confirm(false);
              }}
            />
            {value === "expected"
              ? "Yes, this was expected."
              : "Flag a concern and forget this browser. The session stays open."}
          </label>
        ))}
        <label className="flex items-start gap-2">
          <input
            className="mt-1"
            type="checkbox"
            checked={confirmed}
            onChange={(e) => confirm(e.target.checked)}
          />
          I checked the account, device and sign-in time.
        </label>
        <label className="block">
          Fresh authenticator code
          <Input
            className="mt-1 max-w-48"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        {save.isError && (
          <p role="alert" className="text-destructive">
            {save.error.message}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={!outcome || !confirmed || code.length !== 6}
          >
            {save.isPending ? "Saving…" : "Record review"}
          </Button>
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export default function SignInAlerts({ sessions }: { sessions: () => void }) {
  const [reviewed, setReviewed] = useState(false);
  const [offset, setOffset] = useState(0);
  const [selected, select] = useState<string>();
  const [saved, setSaved] = useState<{ item: SignInAlert; value: Outcome }>();
  const query = useQuery<{ items: SignInAlert[]; more: boolean }>({
    ...fresh,
    queryKey: [path, reviewed, offset],
    queryFn: async () =>
      (
        await apiRequest(
          "GET",
          path + "?reviewed=" + reviewed + "&offset=" + offset
        )
      ).json(),
  });
  const move = (history: boolean, start = 0) => {
    setReviewed(history);
    setOffset(start);
    select(undefined);
    setSaved(undefined);
  };
  return (
    <section className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-display text-2xl">
          <ShieldAlert className="size-5" />
          Unfamiliar sign-ins
        </h2>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw className="mr-2 size-4" />
          Refresh
        </Button>
      </div>
      <p className="max-w-2xl text-muted-foreground">
        These staff members passed two-step sign-in from a browser we didn’t
        recognize. A first visit, private window or cleared cookies can trigger
        an alert. Confirm the sign-in with the account owner through a separate
        channel.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={!reviewed ? "default" : "outline"}
          aria-pressed={!reviewed}
          onClick={() => move(false)}
        >
          Needs review
        </Button>
        <Button
          size="sm"
          variant={reviewed ? "default" : "outline"}
          aria-pressed={reviewed}
          onClick={() => move(true)}
        >
          Review history
        </Button>
      </div>
      {saved && (
        <Card role="status" className="space-y-2 p-4">
          <p>
            {labels[saved.value]} · {saved.item.username} · #
            {saved.item.sessionId.slice(0, 8)}
          </p>
          {saved.value === "concern" && (
            <>
              <p>Browser forgotten. This review did not end any sessions.</p>
              {saved.item.role === "moderator" ? (
                <Button size="sm" onClick={sessions}>
                  Open moderator sessions
                </Button>
              ) : (
                <p>
                  Contact the server operator to secure this super admin
                  account.
                </p>
              )}
            </>
          )}
        </Card>
      )}
      {query.isError ? (
        <p role="alert">Couldn’t load sign-ins. Try refreshing.</p>
      ) : query.isPending ? (
        <p>Loading sign-ins…</p>
      ) : (
        <>
          {!query.data.items.length && (
            <Card className="p-5">
              {offset
                ? "No further sign-ins."
                : reviewed
                ? "No reviews yet."
                : "No sign-ins need review."}
            </Card>
          )}
          {query.data.items.map((item) => (
            <Card key={item.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="break-words">
                    <strong>{item.username}</strong>
                    {item.own ? " (you)" : ""} ·{" "}
                    {item.role === "super_admin" ? "Super admin" : "Moderator"}
                  </p>
                  <p className="flex items-center gap-2">
                    <Monitor className="size-4" />
                    {item.device ?? "Unknown device"} ·{" "}
                    {item.backup ? "Backup code" : "Authenticator"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {when(item.signedInAt)} · #{item.sessionId.slice(0, 8)} ·{" "}
                    {item.active ? "Active session" : "Session ended"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {item.role === "moderator" && item.active && (
                    <Button variant="outline" size="sm" onClick={sessions}>
                      Moderator sessions
                    </Button>
                  )}
                  {!item.outcome && !item.canReview && (
                    <p>Another super admin must review this.</p>
                  )}
                  {!item.outcome && item.canReview && selected !== item.id && (
                    <Button
                      size="sm"
                      onClick={() => {
                        select(item.id);
                        setSaved(undefined);
                      }}
                    >
                      Review sign-in
                    </Button>
                  )}
                </div>
              </div>
              {item.outcome && (
                <p className="mt-3 border-t pt-3">
                  {labels[item.outcome]} · {item.reviewer ?? "Former staff"} ·{" "}
                  {item.reviewedAt && when(item.reviewedAt)}
                </p>
              )}
              {selected === item.id && !item.outcome && item.canReview && (
                <Review
                  item={item}
                  cancel={() => select(undefined)}
                  done={(value) => {
                    select(undefined);
                    setSaved({ item, value });
                  }}
                />
              )}
            </Card>
          ))}
          {(offset > 0 || query.data.more) && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={!offset}
                onClick={() => move(reviewed, offset - 20)}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                disabled={!query.data.more}
                onClick={() => move(reviewed, offset + 20)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
