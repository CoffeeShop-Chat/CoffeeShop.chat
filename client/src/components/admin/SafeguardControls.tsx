import { useState } from "react";
import { apiRequest } from "@/lib/queryClient";
import { evidencePurposes } from "@shared/moderationSafeguards";
import type { EvidenceMessage } from "./ContactReviewPanel";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../ui/dialog";

export function EvidencePurpose({
  reportId,
  onLoaded,
  onCancel,
}: {
  reportId: string;
  onLoaded: (messages: EvidenceMessage[]) => void;
  onCancel: () => void;
}) {
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function open() {
    if (!purpose || busy) return;
    setBusy(true);
    try {
      const response = await apiRequest(
        "POST",
        "/api/admin/reports/" + reportId + "/evidence",
        { purpose }
      );
      onLoaded((await response.json()).evidence);
    } catch {
      setError(true);
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3 rounded-md border p-3 text-sm">
      <label className="block">
        Why do you need evidence outside your assignment?
        <select
          className="mt-2 block w-full rounded-md border bg-background p-2"
          value={purpose}
          disabled={busy}
          onChange={(e) => setPurpose(e.target.value)}
        >
          <option value="">Select a reason to record</option>
          {Object.entries(evidencePurposes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert">
          Evidence unavailable. Check your assignment before trying again.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !purpose} onClick={open}>
          Record and open
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function JustificationDialog({
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  action: string;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setBusy(true);
    try {
      await onConfirm(reason.trim());
    } catch (e) {
      setError(
        e instanceof Error && e.message.startsWith("409: ")
          ? e.message.slice(5)
          : "Unable to verify this action. Refresh the case before trying again."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <label className="text-sm">
          Reason for the audit record (10–500 characters)
          <Textarea
            className="mt-2"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
          />
        </label>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={busy}
            onChange={(e) => setConfirmed(e.target.checked)}
          />{" "}
          I verified the account and understand the effect of this action.
        </label>
        {error && <p role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !confirmed || reason.trim().length < 10}
            onClick={submit}
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EmergencyHold({
  reportId,
  username,
}: {
  reportId: string;
  username: string;
}) {
  const [open, setOpen] = useState(false);
  const [until, setUntil] = useState("");
  if (until)
    return (
      <p role="status" className="text-sm">
        Emergency hold recorded until {new Date(until).toLocaleString()} at the
        latest. Super admin review requested.
      </p>
    );
  return (
    <div>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Emergency hold
      </Button>
      {open && (
        <JustificationDialog
          title={"Pause access for " + username + "?"}
          description="Only for immediate danger. This pauses access for up to one hour and leaves the case open. A different super admin must review your reason. A personal connection still requires reassignment."
          action="Pause for one hour"
          onClose={() => setOpen(false)}
          onConfirm={async (reason) => {
            const res = await apiRequest(
              "POST",
              "/api/admin/reports/" + reportId + "/emergency-hold",
              { reason, confirmed: true }
            );
            setUntil((await res.json()).expiresAt);
          }}
        />
      )}
    </div>
  );
}
