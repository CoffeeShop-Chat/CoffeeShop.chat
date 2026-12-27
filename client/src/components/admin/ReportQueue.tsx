import {useGrant} from "./AdminPermissions";
import { starsFromStored } from "@/lib/ratingDisplay";
import {EvidencePurpose,EmergencyHold} from "./SafeguardControls";
import {evidenceRequired} from "@shared/moderationSafeguards";
import { CaseControls, canDecide, useCaseWork } from "./CaseControls";
import { ReportGuidance } from "./ReportGuidance";
import { guidanceKey, needsOverride, type Guidance, type EnforcementAction } from "@shared/enforcement";
import type { CaseWork } from "@shared/moderation";
import { usePilotFields } from "./PilotPanel";
import { useObservationFields } from "./ObservationPanel";
import { ContactReviewPanel, EvidenceTranscript, type EvidenceMessage } from "./ContactReviewPanel";
import { isContactCase, isHoldCase, isAgeConcern, isEvasionCase, type EvasionReview, type AgeCheckStatus } from "@shared/moderation";
import type { FlagAssessment } from '@shared/moderation';
import { useState, useEffect } from 'react';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { useToast } from '../ui/use-toast';
import { AlertTriangle, UserX, X, ChevronLeft, ChevronRight, Shield, Share2 } from 'lucide-react';
import { RiskTimeline } from "./RiskTimeline";
import SameNetworkPanel from './SameNetworkPanel';
import { apiRequest } from '@/lib/queryClient';
import { StampAvatar } from '@/components/ui/StampAvatar';

interface Report {
  guidance?: Guidance;
  id: string;
  reporterId: string;
  reportedUserId: string;
  reasons: string[];
  customReason?: string;
  status: string;
  work?: CaseWork;
  reportTimestamp: string;
  contextType: string;
  ageCheck?: AgeCheckStatus;
  evasion?: EvasionReview;
  canRequestAgeCheck?: boolean;
  reporter: {
    username: string;
  };
  reportedUser: {
    username: string;
    averageRating: number;
  };
}

type ActionType = 'escalate' | 'dismiss' | EnforcementAction;

const actionDialogCopy: Record<ActionType, { title: string; description: string; confirmLabel: string }> = {
  escalate: {
    title: 'Request a second review',
    description: 'A different moderator will need to assess the case involving',
    confirmLabel: 'Request review',
  },
  dismiss: {
    title: 'Dismiss Report',
    description: 'This will mark the report against',
    confirmLabel: 'Dismiss',
  },
  warn_user: {
    title: 'Warn User',
    description: 'This will send a warning to',
    confirmLabel: 'Warn User',
  },
  restrict_user: {
    title: 'Restrict User',
    description: 'For 72 hours this blocks posting, replies, friend requests, duel challenges and new conversations (replies to people who wrote first still work) for',
    confirmLabel: 'Restrict 72h',
  },
  suspend_user: {
    title: 'Suspend for 7 days',
    description: 'This will disconnect and suspend account access for 7 days for',
    confirmLabel: 'Suspend 7 days',
  },
  ban_user: {
    title: 'Ban User',
    description: 'This will permanently ban',
    confirmLabel: 'Ban User',
  },
};

export default function ReportQueue({ reportId, onResolved, onWorkChanged }: { reportId?: string; onResolved?: () => void; onWorkChanged?: () => void } = {}) {
  const [reports, setReports] = useState<Report[]>([]);
  const workStale = useCaseWork("user",reports,setReports);
  const canBan=useGrant("bans");
  const canInvestigate=useGrant("investigations");
  const canOpenEvidence=useGrant("evidence");
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [page, setPage] = useState(0);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [actionType, setActionType] = useState<ActionType | null>(null);
  const [networkUser, setNetworkUser] = useState<{ id: string; username: string } | null>(null);
  const [assessment, setAssessment] = useState<FlagAssessment | ''>('');
  const [adminNotes, setAdminNotes] = useState('');
  const [purposeId,setPurposeId]=useState<string>();
  const [evidence, setEvidence] = useState<Record<string, EvidenceMessage[]>>({});
  const pilot = selectedReport?.contextType === "pilot";
  const override = needsOverride(selectedReport?.guidance, actionType);
  const confirmingEvasion = !!selectedReport && isEvasionCase(selectedReport) && actionType === "ban_user";
  const opened = !!selectedReport && !!evidence[selectedReport.id]?.length;
  const comparison = useObservationFields(!pilot && opened);
  const classification = usePilotFields(actionType !== "dismiss");
  const { toast } = useToast();

  const pageSize = 20;

  useEffect(() => {
    loadReports();
  }, [statusFilter, page, reportId]);

  async function loadReports() {
    try {
      setLoading(true);
      setLoadFailed(false);
      const response = await fetch(
        `/api/admin/reports?status=${statusFilter}&limit=${pageSize}&offset=${page * pageSize}${reportId ? "&id=" + encodeURIComponent(reportId) : ""}`,
        { credentials: 'include' }
      );

      if (!response.ok) throw new Error('Failed to load reports');

      const data = await response.json();
      setReports(data);
    } catch (error) {
      setLoadFailed(true);
      console.error('Error loading reports:', error);
      toast({
        title: 'Error',
        description: 'Failed to load reports',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }

  async function ageAction(report: Report, action: "request" | "refresh") {
    if (action === "request" && !window.confirm(
      "Have you reviewed the evidence and found credible signs this account holder is under 18? " +
      "This pauses access pending review. A report alone is insufficient."
    )) return;
    try {
      await apiRequest("POST", "/api/admin/reports/" + report.id + "/age-verification", {
        action, reviewedAgeEvidence: action === "request",
      });
      await loadReports();
    } catch (error) {
      toast({title: "Age check unavailable", description: error instanceof Error ? error.message : "Refresh the case and try again.", variant: "destructive"});
    }
  }

  async function handleAction(report: Report, action: ActionType) {
    try {
      await apiRequest('PATCH', `/api/admin/reports/${report.id}/action`, {
        action,
        expectedGuidance: !pilot && action !== "dismiss" ? guidanceKey(report.guidance) : undefined,
        adminNotes: adminNotes || undefined,
        feedback: pilot && action !== "escalate" ? classification.feedback : undefined,
        ...(comparison.observation && {observation: comparison.observation}),
        flagAssessment: report.contextType === 'auto' && assessment ? assessment : undefined,
      });

      const actionDescriptions: Record<typeof action, string> = {
        escalate: 'Second review requested',
        dismiss: 'Report dismissed',
        warn_user: 'User warned successfully',
        restrict_user: 'User restricted successfully',
        suspend_user: 'Account suspended for 7 days',
        ban_user: 'User banned successfully',
      };

      toast({
        title: 'Success',
        description: actionDescriptions[action],
      });

      comparison.reset();
      setSelectedReport(null);
      setActionType(null);
      setAdminNotes('');
      if (onResolved) onResolved();
      else loadReports();
    } catch (error) {
      console.error('Error performing action:', error);
      if (error instanceof Error && error.message.startsWith("409:")) void loadReports();
      toast({
        title: 'Error',
        description: error instanceof Error && (/^(400|409):/.test(error.message) || report.contextType === "pilot" || isEvasionCase(report))
          ? error.message.replace(/^\d+: /, "") : 'Failed to perform action',
        variant: 'destructive',
      });
    }
  }

  async function loadEvidence(reportId: string) {
    setPurposeId(undefined);
    if (evidence[reportId]) {
      setEvidence((e) => {
        const rest = { ...e };
        delete rest[reportId];
        return rest;
      });
      return;
    }
    try {
      const res = await fetch(`/api/admin/reports/${reportId}/evidence`, { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setEvidence((e) => ({ ...e, [reportId]: data.evidence }));
      } else if(res.status===403 && (await res.json()).message===evidenceRequired) {
        setPurposeId(reportId);
      } else throw new Error();
    } catch {
      toast({title:"Evidence unavailable",description:"Refresh the case and check for a personal connection.",variant:"destructive"});
    }
  }

  function formatDate(dateString: string) {
    return new Date(dateString).toLocaleString();
  }

  function statusDotClass(status: string) {
    switch (status) {
      case 'pending':
        return 'bg-warn';
      case 'reviewed':
        return 'bg-success';
      case 'dismissed':
        return 'bg-muted-foreground';
      default:
        return 'bg-muted-foreground';
    }
  }

  const decisionBlocked = !!selectedReport && !reports.some(row =>
    row.id === selectedReport.id && row.status === "pending" && canDecide(row.work) &&
    (actionType === "dismiss" || guidanceKey(row.guidance) === guidanceKey(selectedReport.guidance)));
  if (loadFailed) return <Button variant="outline" onClick={loadReports}>Retry loading reports</Button>;
  if (reportId && !loading && !reports.length) return <p>This report is no longer pending.</p>;

  return (
    <div className="space-y-6">
      {/* Header */}
      {!reportId && <div className="flex items-end justify-between gap-4">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">—— inbox ——</div>
          <h2 className="font-display text-2xl font-medium leading-none text-foreground">
            Reports · {reports.length} {statusFilter}
          </h2>
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="reviewed">Reviewed</SelectItem>
            <SelectItem value="dismissed">Dismissed</SelectItem>
          </SelectContent>
        </Select>
      </div>}

      {/* Reports List */}
      {loading ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <p className="font-mono text-sm uppercase tracking-cap text-muted-foreground">Loading reports…</p>
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <AlertTriangle className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
          <p className="font-display text-lg text-foreground">All clear here.</p>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            No {statusFilter} reports
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {reports.map((report) => (
            <div
              key={report.id}
              className="space-y-4 rounded-xl border border-border bg-card p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <StampAvatar seed={report.reportedUser.username} />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-base text-foreground">
                        {report.reportedUser.username}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                        ⭐ {starsFromStored(report.reportedUser.averageRating).toFixed(1)}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                        <i className={`h-1.5 w-1.5 rounded-full ${statusDotClass(report.status)}`} />
                        {report.status}
                      </span>
                    </div>
                    <p className="flex items-center gap-1.5 font-mono text-[11px] tracking-cap text-muted-foreground">
                      <StampAvatar seed={report.reporter.username} size="sm" className="!h-4 !w-4 !rounded text-[9px]" />
                      reported by {report.reporter.username} · {formatDate(report.reportTimestamp)}
                    </p>
                    {canInvestigate && <button
                      type="button"
                      onClick={() => setNetworkUser({ id: report.reportedUserId, username: report.reportedUser.username })}
                      className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-cap text-crema-text underline-offset-2 hover:underline"
                    >
                      <Share2 className="h-3 w-3" aria-hidden="true" />
                      Same network
                    </button>}
                    {report.contextType !== "pilot" && <div><RiskTimeline userId={report.reportedUserId} username={report.reportedUser.username} currentCase={report.id}/></div>}
                  </div>
                </div>
                {report.status === 'pending' && canDecide(report.work) && (
                  <div className="flex flex-wrap gap-2">
                    {report.contextType === "pilot" && report.reasons[0] !== "Second review requested" && (
                      <Button size="sm" variant="outline" onClick={() => {
                        setSelectedReport(report);
                        setActionType("escalate");
                      }}>Second review</Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('dismiss');
                      }}
                    >
                      <X className="w-4 h-4 mr-1" />
                      {isHoldCase(report) || report.ageCheck || report.evasion?.limitUntil ? "Dismiss and release" : "Dismiss"}
                    </Button>
                    {!isHoldCase(report) && !isAgeConcern(report) && !isEvasionCase(report) && <>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('warn_user');
                      }}
                    >
                      <AlertTriangle className="w-4 h-4 mr-1" />
                      Warn
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('restrict_user');
                      }}
                    >
                      <Shield className="w-4 h-4 mr-1" />
                      Restrict 72h
                    </Button>
                    {canBan && report.guidance && <Button size="sm" variant="outline" onClick={() => {
                      setSelectedReport(report);
                      setActionType("suspend_user");
                    }}>Suspend 7 days</Button>}
                    </>}
                    {canBan && <Button
                      size="sm"
                      variant="destructive"
                      disabled={isEvasionCase(report) && !report.evasion}
                      onClick={() => {
                        setSelectedReport(report);
                        setActionType('ban_user');
                      }}
                    >
                      <UserX className="w-4 h-4 mr-1" />
                      Ban User
                    </Button>}
                  </div>
                )}
              </div>

              {workStale && report.status === "pending" && <p role="status" className="text-sm text-warn-text">Ownership may be out of date. Refresh the case before acting.</p>}
              {report.status === "closed" && <p role="status">This case is no longer pending.</p>}
              {report.status === "pending" && <ReportGuidance report={report}/>}
              {report.work?.emergencyEligible && <EmergencyHold key={report.id} reportId={report.id} username={report.reportedUser.username}/>}
              <CaseControls kind="user" id={report.id} work={report.work}
                pilot={report.contextType === "pilot"} refresh={() => {void loadReports(); onWorkChanged?.();}}
                onChange={work => {
                  setReports(rows=>rows.map(row=>row.id===report.id ? {...row,work} : row));
                  onWorkChanged?.();
                }} />
              <div className="space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">Reasons</p>
                <div className="flex flex-wrap gap-1.5">
                  {report.reasons.map((reason, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-cap text-foreground"
                    >
                      {reason}
                    </span>
                  ))}
                </div>
                {isEvasionCase(report) && report.status === "pending" && (
                  <div className="space-y-2 rounded-md border border-amber-400/50 bg-amber-500/10 p-3 text-sm">
                    {report.evasion ? <>
                      <p>Possible link to <strong>{report.evasion.username}</strong>, banned {formatDate(report.evasion.bannedAt)}.</p>
                      <p>{report.evasion.limitUntil
                        ? "New contact and public posting limited until " + formatDate(report.evasion.limitUntil) + ". Dismiss to release early."
                        : "No active restriction from this report."}</p>
                      <p>Devices and networks can be shared, and bios can be copied. Check independent evidence before confirming evasion.</p>
                    </> : <p>The original ban is no longer active. Dismiss this report.</p>}
                  </div>
                )}
                {isHoldCase(report) && report.status === "pending" && (
                  <p className="rounded-md border border-amber-400/50 bg-amber-500/10 p-3 text-sm">
                    {report.reasons[0] === "safety: age_disclosure"
                      ? "Access paused pending an age review."
                      : "A 24-hour safety hold started when this case opened."}
                    {" "}The submission was withheld. Review the evidence before releasing this hold or confirming a permanent ban.
                  </p>
                )}
                {canOpenEvidence && report.status === "pending" && canDecide(report.work) && isAgeConcern(report) && (
                  <div className="space-y-2 rounded-md border p-3 text-sm">
                    <p className="font-semibold">Age review</p>
                    {report.ageCheck ? <>
                      <p>Access paused. {report.ageCheck.state === "verified"
                        ? "Veriff confirmed 18+. Review the evidence before releasing this case."
                        : report.ageCheck.canRefresh ? "Awaiting a decision from Veriff."
                        : report.ageCheck.canStart ? "Waiting for the account holder to start verification."
                        : report.ageCheck.state === "starting" ? "Preparing a verification session."
                        : "Age unconfirmed. Review manually. An incomplete or failed check does not establish age."}</p>
                      {report.ageCheck.canRefresh && <Button variant="outline" size="sm"
                        onClick={() => ageAction(report, "refresh")}>Check Veriff result</Button>}
                    </> : report.canRequestAgeCheck ? <>
                      <p>Only request proof after reviewing credible evidence about this account holder. Never ask for documents in chat or email.</p>
                      <Button variant="outline" size="sm" onClick={() => ageAction(report, "request")}>Request 18+ verification</Button>
                    </> : <p>Online age checks are off. Review manually. Never request ID by chat or email.</p>}
                  </div>
                )}
                {report.customReason && (
                  <blockquote className="mt-2 border-l-2 border-border pl-3 font-mono text-[12px] text-muted-foreground">
                    “{report.customReason}”
                  </blockquote>
                )}
              </div>

              {canOpenEvidence && !report.work?.conflict && !isEvasionCase(report) && (report.contextType === 'conversation' || report.contextType === 'auto' || report.contextType === 'pilot') && (
                <div className="mt-3">
                  {purposeId===report.id ? <EvidencePurpose reportId={report.id} onCancel={()=>setPurposeId(undefined)}
                    onLoaded={messages=>{setEvidence(e=>({...e,[report.id]:messages})); setPurposeId(undefined);}}/> :
                  <Button variant="outline" size="sm" onClick={() => loadEvidence(report.id)}>
                    {evidence[report.id] ? 'Hide' : 'View'} conversation evidence
                  </Button>}
                  {evidence[report.id] && <>
                    <EvidenceTranscript messages={evidence[report.id]}
                      subject={{id:report.reportedUserId,username:report.reportedUser.username}}
                      peer={report.contextType === "auto" || report.contextType === "pilot" ? "Other participant" : report.reporter.username} />
                    {report.status === "pending" && canDecide(report.work) && isContactCase(report) &&
                      evidence[report.id].some(m => m.senderId === report.reportedUserId) &&
                      (report.contextType === "conversation" || evidence[report.id].some(m => m.senderId !== report.reportedUserId)) &&
                      <ContactReviewPanel reportId={report.id}
                        subject={{id:report.reportedUserId,username:report.reportedUser.username}} />}
                  </>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {!reportId && reports.length > 0 && (
        <div className="flex items-center justify-between pt-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(p => Math.max(0, p - 1))}
            disabled={page === 0}
          >
            <ChevronLeft className="w-4 h-4 mr-1" />
            Previous
          </Button>
          <span className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            Page {page + 1}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(p => p + 1)}
            disabled={reports.length < pageSize}
          >
            Next
            <ChevronRight className="w-4 h-4 ml-1" />
          </Button>
        </div>
      )}

      {/* Action Confirmation Dialog */}
      <AlertDialog open={!!selectedReport && !!actionType} onOpenChange={() => {
        comparison.reset();
        classification.reset();
        setSelectedReport(null);
        setActionType(null);
        setAssessment('');
        setAdminNotes('');
      }}>
        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {actionType && actionDialogCopy[actionType].title}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <span>
                {actionType && actionDialogCopy[actionType].description}{' '}
                <strong>{selectedReport?.reportedUser.username}</strong>.
              </span>
              {selectedReport && (isHoldCase(selectedReport) || selectedReport.ageCheck || selectedReport.evasion?.limitUntil) && actionType === "dismiss" &&
                " This will release this case’s hold. Other restrictions remain in effect."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {selectedReport && actionType !== "dismiss" && <ReportGuidance report={selectedReport}/>}
          {pilot && !opened && <p role="alert" className="text-sm">Open the conversation evidence before selecting an action.</p>}
          {pilot && opened && actionType !== "escalate" && classification.fields}
          {comparison.fields}

          {selectedReport?.contextType === 'auto' && (
            <label className="grid gap-2 text-sm">
              {confirmingEvasion ? "Did independent evidence confirm ban evasion?" : "Did the automatic flag identify a real issue? (optional)"}
              <select className="rounded-md border bg-background p-2" value={assessment}
                onChange={event => setAssessment(event.target.value as FlagAssessment | '')}>
                <option value="">Uncertain or insufficient evidence</option>
                <option value="confirmed">{confirmingEvasion ? "Yes, I confirmed evasion" : "Yes, at least one match was valid"}</option>
                {actionType === 'dismiss' && <option value="false_positive">No, all matches were false positives</option>}
              </select>
            </label>
          )}
          {actionType !== "escalate" && <div className="space-y-2">
            <label htmlFor="report-decision-notes" className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">{override ? "Why choose a different action? (required)" : confirmingEvasion ? "Document independent evidence (required)" : "Admin Notes (optional)"}</label>
            <Textarea
              id="report-decision-notes"
              maxLength={500}
              placeholder="Add notes about your decision..."
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              rows={3}
            />
          </div>}

          {decisionBlocked && <p role="alert">The case status, guidance or reviewer changed. Cancel and check the case before acting.</p>}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={decisionBlocked || (override && !/[\p{L}\p{N}]/u.test(adminNotes)) || (pilot && (!opened || (actionType !== "escalate" && !classification.valid))) ||
                (confirmingEvasion && (assessment !== "confirmed" || !adminNotes.trim()))}
              onClick={() => selectedReport && actionType && handleAction(selectedReport, actionType)}
              className={actionType === 'ban_user' ? 'bg-destructive hover:bg-destructive/90' : ''}
            >
              {actionType && actionDialogCopy[actionType].confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {networkUser && (
        <SameNetworkPanel user={networkUser} onClose={() => setNetworkUser(null)} onChanged={loadReports} />
      )}
    </div>
  );
}
