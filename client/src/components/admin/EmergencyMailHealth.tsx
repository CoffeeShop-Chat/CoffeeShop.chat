import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  emergencyTestMinutes,
  emergencyTestDays,
  receiptMinutes,
  receiptPattern,
  type EmergencyTestHealth,
} from "@shared/incidentFollowUps";
import { apiRequest } from "@/lib/queryClient";
import { Input } from "../ui/input";
import { Button } from "../ui/button";

function Stamp({ at }: { at: string | null }) {
  return at ? (
    <time dateTime={at}>{new Date(at).toLocaleString()}</time>
  ) : (
    <>None recorded</>
  );
}

function DeliveryDates({
  title,
  accepted,
  failed,
}: {
  title: string;
  accepted: string | null;
  failed: string | null;
}) {
  const recentFailure =
    failed && (!accepted || Date.parse(failed) > Date.parse(accepted));
  return (
    <div className="space-y-1 rounded-md bg-muted p-3">
      <h6 className="font-semibold">{title}</h6>
      <dl className="space-y-1 text-xs">
        <div>
          <dt className="text-muted-foreground">Last accepted</dt>
          <dd>
            <Stamp at={accepted} />
          </dd>
        </div>
        <div
          className={recentFailure ? "font-medium text-warn-text" : undefined}
        >
          <dt>Last failure</dt>
          <dd>
            <Stamp at={failed} />
          </dd>
        </div>
      </dl>
    </div>
  );
}

const outcomes = {
  confirmed: "Confirmed",
  expired: "Expired",
  locked: "Receipt locked",
  accepted: "Accepted",
  failed: "Failed",
  unconfirmed: "Unconfirmed",
};
type MailTest = EmergencyTestHealth["tests"][number];
function ReceiptField({
  test,
  disabled,
  verify,
}: {
  test: MailTest;
  disabled: boolean;
  verify: (testId: string, code: string) => void;
}) {
  const [code, setCode] = useState("");
  const reference = test.id.slice(0, 8).toUpperCase();
  return (
    <div className="rounded-md border p-3 space-y-2">
      <div className="flex flex-wrap justify-between gap-1">
        <label className="font-medium" htmlFor={"receipt-" + test.id}>
          Receipt code · {reference}
        </label>
        <span className="text-xs text-muted-foreground">
          {test.attemptsRemaining}{" "}
          {test.attemptsRemaining === 1 ? "attempt" : "attempts"} left
        </span>
      </div>
      <p className="text-xs">
        Expires <Stamp at={test.receiptExpiresAt} />
      </p>
      <div className="flex flex-wrap gap-2">
        <Input
          id={"receipt-" + test.id}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="RCPT-XXXX-XXXX-XXXX-XXXX"
          value={code}
          maxLength={40}
          disabled={disabled}
          onChange={(e) => setCode(e.target.value)}
          className="min-w-0 flex-1 basis-60 font-mono text-sm"
        />
        <Button
          type="button"
          disabled={disabled || !receiptPattern.test(code.trim())}
          onClick={() => {
            verify(test.id, code.trim());
            setCode("");
          }}
        >
          Confirm receipt
        </Button>
      </div>
    </div>
  );
}

export default function EmergencyMailHealth({
  health,
  asOf,
  ready,
  locked,
  disabled,
  path,
}: {
  health: EmergencyTestHealth;
  asOf: string;
  ready: boolean;
  locked: boolean;
  disabled: boolean;
  path: string;
}) {
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ error: boolean; message: string }>();
  const [expired, setExpired] = useState<string>();
  const { retryAt } = health;
  // The server clock determines the remaining time even on a device with a skewed clock.
  const [expiredThrough, setExpiredThrough] = useState(0);
  useEffect(() => {
    const timers = health.tests.flatMap((test) => {
      if (!test.attemptsRemaining || !test.receiptExpiresAt) return [];
      const end = Date.parse(test.receiptExpiresAt);
      return [
        setTimeout(
          () => setExpiredThrough((prev) => Math.max(prev, end)),
          Math.max(0, end - Date.parse(asOf))
        ),
      ];
    });
    return () => timers.forEach(clearTimeout);
  }, [asOf, health.tests]);
  const timedOut = (test: MailTest) =>
    test.outcome === "accepted" &&
    !!test.receiptExpiresAt &&
    Date.parse(test.receiptExpiresAt) <= expiredThrough;
  const pending = health.tests.filter(
    (test) => test.attemptsRemaining && !timedOut(test)
  );
  const verify = async (testId: string, code: string) => {
    if (busy || disabled || locked || !ready) return;
    setBusy(true);
    setResult(undefined);
    try {
      await apiRequest("POST", path + "/readiness/confirm-receipt", {
        testId,
        code,
      });
      setResult({
        error: false,
        message:
          "Receipt confirmed for test " +
          testId.slice(0, 8).toUpperCase() +
          ".",
      });
    } catch (error) {
      const status = (error as { status?: number })?.status;
      setResult({
        error: true,
        message:
          status === 422
            ? "Incorrect receipt code. Check the test reference with the operator."
            : status === 429
            ? "Attempt limit reached. Check the test history before trying again."
            : status === 409
            ? "This test can no longer be confirmed. Check the test history."
            : "Could not confirm receipt. Refresh readiness and check the test history.",
      });
    } finally {
      await client.invalidateQueries({ queryKey: [path, "readiness"] });
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(
      () => setExpired(retryAt),
      Math.max(0, Date.parse(retryAt) - Date.parse(asOf))
    );
    return () => clearTimeout(timer);
  }, [retryAt, asOf]);
  const cooling = retryAt && retryAt !== expired;
  const canSend = ready && !locked && !cooling;
  const submit = async () => {
    if (!confirm || !canSend || busy || disabled) return;
    setBusy(true);
    try {
      await apiRequest("POST", path + "/readiness/test-email", {
        confirmed: true,
      });
      setResult({
        error: false,
        message:
          "The provider accepted the test. Ask the operator for the receipt code.",
      });
    } catch (error) {
      const status = (error as { status?: number })?.status;
      setResult({
        error: true,
        message:
          status === 429
            ? "A test was requested recently. Check the next available time."
            : status === 423
            ? "Email tests are paused during lockdown."
            : status === 409
            ? "Emergency operator email is unavailable."
            : "Test delivery could not be confirmed. Check the history and the operator inbox before trying again.",
      });
    } finally {
      setConfirm(false);
      await client.invalidateQueries({ queryKey: [path, "readiness"] });
      setBusy(false);
    }
  };
  return (
    <section
      aria-label="Emergency email delivery"
      className="mt-3 space-y-3 border-y py-3"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <DeliveryDates
          title="Emergency alerts · All contacts"
          accepted={health.lastAlertAcceptedAt}
          failed={health.lastAlertFailedAt}
        />
        {ready && (
          <DeliveryDates
            title="Tests · Current contact"
            accepted={health.lastTestAcceptedAt}
            failed={health.lastTestFailedAt}
          />
        )}
      </div>
      {ready && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Test every {emergencyTestDays} days. Provider acceptance does not
            confirm inbox delivery.
          </p>
          <p>
            Last confirmed receipt · <Stamp at={health.lastConfirmedAt} />
          </p>
          {pending.length > 0 && !locked && (
            <>
              <p className="text-xs text-muted-foreground">
                Ask the operator for the matching reference and RCPT code
                through a trusted channel. Never enter a sign-in or backup code
                here.
              </p>
              {pending.map((test) => (
                <ReceiptField
                  key={test.id}
                  test={test}
                  disabled={busy || disabled}
                  verify={verify}
                />
              ))}
            </>
          )}
          {health.tests[0] &&
            (timedOut(health.tests[0]) ||
              health.tests[0].outcome === "expired" ||
              health.tests[0].outcome === "locked") && (
              <p className="text-warn-text">
                The last receipt code{" "}
                {health.tests[0].outcome === "locked" ? "is locked" : "expired"}
                . Send a new test to confirm delivery.
              </p>
            )}
          {locked ? (
            <p>Email tests are paused during lockdown.</p>
          ) : cooling ? (
            <p>
              Next test available <Stamp at={retryAt} />.
            </p>
          ) : confirm ? (
            <div className="space-y-2 rounded-md border p-3">
              <p>
                Send one test email with a {receiptMinutes}-minute receipt code
                to the configured operator? This leaves emergency alerts and
                reviewer access unchanged. All admins will wait{" "}
                {emergencyTestMinutes} minutes before another test.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy || disabled} onClick={submit}>
                  {busy ? "Sending…" : "Confirm test email"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setConfirm(false)}
                >
                  Cancel test
                </Button>
              </div>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || disabled}
              onClick={() => {
                setConfirm(true);
                setResult(undefined);
              }}
            >
              Test operator email
            </Button>
          )}
        </div>
      )}
      {result && (
        <p role={result.error ? "alert" : "status"}>{result.message}</p>
      )}
      <details>
        <summary className="cursor-pointer font-medium">
          Recent email tests
        </summary>
        {health.tests.length ? (
          <ol className="mt-2 divide-y text-xs">
            {health.tests.map((test) => (
              <li key={test.startedAt} className="space-y-1 py-2">
                <p className="break-words">
                  <strong>
                    {test.administrator || "Former administrator"}
                  </strong>{" "}
                  · <Stamp at={test.startedAt} />
                </p>
                <p
                  className={
                    test.outcome === "failed" ? "text-warn-text" : undefined
                  }
                >
                  {test.id && <>Test {test.id.slice(0, 8).toUpperCase()} · </>}
                  {outcomes[timedOut(test) ? "expired" : test.outcome]}
                  {test.finishedAt && (
                    <>
                      {" "}
                      ·{" "}
                      {test.outcome === "confirmed" ||
                      test.outcome === "locked" ||
                      test.outcome === "expired" ||
                      timedOut(test)
                        ? "Accepted "
                        : ""}
                      <Stamp at={test.finishedAt} />
                    </>
                  )}
                </p>
                {test.confirmedAt && (
                  <p className="break-words">
                    Confirmed by{" "}
                    <strong>
                      {test.confirmedBy || "Former administrator"}
                    </strong>{" "}
                    · <Stamp at={test.confirmedAt} />
                  </p>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2">No tests recorded.</p>
        )}
      </details>
    </section>
  );
}
