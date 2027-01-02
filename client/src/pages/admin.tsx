import AdminLockdown from "../components/admin/AdminLockdown";
import SecurityAudit from "../components/admin/SecurityAudit";
import {TemporarySummary} from "../components/admin/TemporaryAccess";
import type {TemporaryTool} from "@shared/adminPermissions";
import {AdminIdle, type SessionTiming} from "../components/admin/AdminIdle";
import SignInAlerts, {SignInCount} from "../components/admin/SignInAlerts";
import ModeratorSessions, {InactivityCount} from "../components/admin/ModeratorSessions";
import {AdminPermissions} from "../components/admin/AdminPermissions";
import AccessAlertNotice from "../components/admin/AccessAlerts";
import ModeratorAccess,{AccessReviewCount} from "../components/admin/ModeratorAccess";
import {effectivePermissions,type Permission} from "@shared/adminPermissions";
import Approvals,{ApprovalNotice} from "../components/admin/Approvals";
import StaffAlerts, { StaffAlertNotice, StaffAlertCount } from "../components/admin/StaffAlerts";
import BanAppealsQueue from "../components/admin/BanAppealsQueue";
import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { Card } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Shield, Users, FileText, AlertTriangle, LogOut, Key, Flag, Bug, Lightbulb, Mail, DoorOpen, ShieldCheck, HelpCircle } from 'lucide-react';
import { apiRequest, setAdminCsrfTokenGetter, setAdminCsrfTokenRefresher } from '../lib/queryClient';
import { DeadlineAlerts } from '../components/admin/ReviewDeadlines';
import type { DeadlineFilter } from '@shared/moderation';
import ModerationPanel from '../components/admin/ModerationPanel';
import ModeratorAccountability from '../components/admin/ModeratorAccountability';
import QualityReviews, { AssignedAlert, QualityAlert } from '../components/admin/QualityReviews';
import type { QualityStage } from '@shared/qualityReview';
import ReportQueue from '../components/admin/ReportQueue';
import UserManagement from '../components/admin/UserManagement';
import PostModeration from '../components/admin/PostModeration';
import PostReportsQueue from '../components/admin/PostReportsQueue';
import ChangePasswordModal from '../components/admin/ChangePasswordModal';
import SecurityDialog from '../components/admin/twoStep/SecurityDialog';
import BugReportsQueue from '../components/admin/BugReportsQueue';
import FeatureRequestsQueue from '../components/admin/FeatureRequestsQueue';
import SupportBotCounts from '../components/admin/SupportBotCounts';
import InviteRequestsQueue from '../components/admin/InviteRequestsQueue';
import CityCapacitySettings from '../components/admin/CityCapacitySettings';
import JoiningSettings from '../components/admin/JoiningSettings';
import ServerIdentitySettings from '../components/admin/ServerIdentitySettings';
import { adminPanelUrl } from '@/lib/adminPanelPath';
import { reloadIfUpdated } from '@/lib/appBuild';

function firstTool(tools: Permission[]) {
  return tools.includes("cases")?"moderation":tools.includes("investigations")?"users":
    tools.includes("support")?"bugs":tools.includes("settings")?"invites":"none";
}
type TimedTool = TemporaryTool & {remainingMs:number};
function toolDeadlines(tools:TimedTool[] | undefined,started:number){
  return (tools??[]).map(t=>({...t,deadline:started+t.remainingMs}));
}

export default function AdminPanel() {
  const [location, setLocation] = useLocation();
  const [view, setView] = useState<{tab:string; deadline:DeadlineFilter; qualityStage?:QualityStage; unreadAccess?:boolean}>({tab:'moderation', deadline:'all'});
  const [grants,setGrants]=useState<Permission[]>([]);
  const can=(p:Permission)=>grants.includes(p);
  const [temporary,setTemporary]=useState<ReturnType<typeof toolDeadlines>>([]);
  const grantKey=grants.join(",");
  useEffect(()=>{
    if(!temporary.length)return;
    const deadline=Math.min(...temporary.map(t=>t.deadline));
    const prune=()=>{
      const now=Date.now();
      if(now<deadline)return;
      const expired=temporary.filter(t=>t.deadline<=now).map(t=>t.permission);
      const kept=effectivePermissions("moderator",grants.filter(p=>!expired.includes(p)));
      setGrants(kept);
      setTemporary(temporary.filter(t=>kept.includes(t.permission)));
      setView({tab:firstTool(kept),deadline:"all"});
    };
    const timer=window.setTimeout(prune,Math.min(2147483647,Math.max(0,deadline-Date.now())));
    document.addEventListener("visibilitychange",prune);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",prune)};
  },[temporary,grants]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [timing,setTiming] = useState<SessionTiming>();
  const [adminId, setAdminId] = useState<string>();
  const [adminEmail, setAdminEmail] = useState<string>('');
  const [adminRole, setAdminRole] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showSecurity, setShowSecurity] = useState(false);
  const [passwordChangeRequired, setPasswordChangeRequired] = useState(false);
  const [csrfToken, setCsrfToken] = useState<string | null>(null);

  useEffect(() => {
    checkAdminStatus();
  }, []);

  // Only recheck the admin cookie. The member session is independent.
  useEffect(() => {
    if (!isAdmin) return;
    let disposed = false;
    let checking = false;
    const expire = () => {
      if (disposed) return;
      setIsAdmin(false);
      setCsrfToken(null);
      setLocation(adminPanelUrl('/login'));
    };
    const verify = async () => {
      if (checking || document.hidden) return;
      checking = true;
      const started = Date.now();
      try {
        const res = await fetch('/api/admin/check-auth', { credentials: 'include', cache: 'no-store' });
        if (res.status === 401) return expire();
        if (!res.ok) return;
        const result = await res.json();
        if (disposed) return;
        if (!result.isAdmin || result.admin?.id !== adminId || (timing && timing.id !== result.clock?.id)) expire();
        else {
          if(result.clock)setTiming({...result.clock,started});
          const tools=effectivePermissions(result.admin?.role,result.admin?.permissions);
          if(tools.join(",")!==grantKey){
            setGrants(tools);
            setTemporary(toolDeadlines(result.admin?.temporary,started));
            setView({tab:firstTool(tools),deadline:"all"});
          }
        }
      } catch {
        // A network failure is inconclusive. Retry on the next focus or poll.
      } finally { checking = false; }
    };
    const timer = window.setInterval(verify, 30_000);
    window.addEventListener('focus', verify);
    window.addEventListener('admin-session-expired', expire);
    document.addEventListener('visibilitychange', verify);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', verify);
      window.removeEventListener('admin-session-expired', expire);
      document.removeEventListener('visibilitychange', verify);
    };
  }, [isAdmin, adminId, timing?.id, setLocation,grantKey]);

  // Add noindex meta tag to prevent search engine indexing
  useEffect(() => {
    const metaTag = document.createElement('meta');
    metaTag.name = 'robots';
    metaTag.content = 'noindex, nofollow';
    document.head.appendChild(metaTag);

    return () => {
      // Cleanup on unmount
      if (document.head.contains(metaTag)) {
        document.head.removeChild(metaTag);
      }
    };
  }, []);

  useEffect(() => {
    // Check if password change is required via query param
    const params = new URLSearchParams(location.split('?')[1] || '');
    if (params.get('changePassword') === 'required') {
      setPasswordChangeRequired(true);
      setShowPasswordModal(true);
    }
  }, [location]);

  // Fetch and manage admin CSRF token
  useEffect(() => {
    async function fetchAdminCsrfToken() {
      try {
        const response = await fetch('/api/admin/csrf-token', {
          credentials: 'include',
        });

        if (response.ok) {
          const data = await response.json();
          setCsrfToken(data.token);
        } else {
          console.error('Failed to fetch admin CSRF token');
        }
      } catch (error) {
        console.error('Error fetching admin CSRF token:', error);
      }
    }

    // Only fetch token if admin is authenticated
    if (isAdmin) {
      fetchAdminCsrfToken();
    }
  }, [isAdmin]);

  // Register CSRF token getter and refresh function
  useEffect(() => {
    if (!csrfToken) return;

    // Provide token to apiRequest helper. The admin slot, not the user's: a regular
    // user may be signed in on this browser too, with a different CSRF token.
    setAdminCsrfTokenGetter(() => csrfToken);

    // Provide refresh function
    const refreshToken = async () => {
      try {
        const response = await fetch('/api/admin/csrf-token', {
          credentials: 'include',
        });

        if (response.ok) {
          const data = await response.json();
          setCsrfToken(data.token);
          return data.token;
        }
      } catch (error) {
        console.error('Error refreshing admin CSRF token:', error);
      }
      return null;
    };

    setAdminCsrfTokenRefresher(refreshToken);

    // Cleanup on unmount - unregister token getter
    return () => {
      setAdminCsrfTokenGetter(() => null);
      setAdminCsrfTokenRefresher(async () => {});
    };
  }, [csrfToken]);

  async function checkAdminStatus() {
    const started = Date.now();
    try {
      const response = await fetch('/api/admin/check-auth', {
        credentials: 'include',
      });

      // An admin tab left open across an update reloads to get the new page.
      if (reloadIfUpdated(response)) return;

      if (!response.ok) {
        setLocation(adminPanelUrl('/login'));
        return;
      }

      const data = await response.json();

      if (!data.isAdmin) {
        setLocation(adminPanelUrl('/login'));
        return;
      }

      const tools=effectivePermissions(data.admin?.role,data.admin?.permissions);
      setGrants(tools);
      setTemporary(toolDeadlines(data.admin?.temporary,started));
      const initialTab=firstTool(tools);
      setView(current=>current.tab==="moderation"&&initialTab!=="moderation"?{tab:initialTab,deadline:"all"}:current);
      if(data.clock) setTiming({...data.clock,started});
      setIsAdmin(true);
      setAdminId(data.admin?.id);
      setAdminEmail(data.admin?.email || '');
      setAdminRole(data.admin?.role || '');

      // Check if password change is required
      if (data.admin?.mustChangePassword) {
        setPasswordChangeRequired(true);
        setShowPasswordModal(true);
      }
    } catch (error) {
      console.error('Admin auth check failed:', error);
      setLocation(adminPanelUrl('/login'));
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    try {
      // Through apiRequest: the route needs the admin CSRF token (a bare fetch got 403
      // and left the session open).
      await apiRequest('POST', '/api/admin/auth/logout');
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      setLocation(adminPanelUrl('/login'));
    }
  }

  function handlePasswordModalClose() {
    if (passwordChangeRequired) {
      // Don't allow closing if password change is required
      return;
    }
    setShowPasswordModal(false);
  }

  function handlePasswordChanged() {
    setPasswordChangeRequired(false);
    setShowPasswordModal(false);
    // Refresh admin status
    checkAdminStatus();
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <Shield className="w-10 h-10 mx-auto mb-4 text-primary animate-pulse" />
          <p className="font-mono text-sm uppercase tracking-cap text-muted-foreground">Verifying admin access…</p>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return null;
  }

  return (
    <div className="min-h-screen bg-background">
      {timing && <AdminIdle key={timing.id} timing={timing} logout={handleLogout} />}
      {/* Header */}
      <div className="border-b border-border bg-card">
        <div className="container mx-auto px-4 py-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-secondary font-display text-xl text-secondary-foreground">c</span>
              <div>
                <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">—— staff entrance ——</div>
                <h1 className="font-display text-3xl leading-none">Mind the room.</h1>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                  {adminEmail} · {adminRole === 'super_admin' ? 'super admin' : 'moderator'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowSecurity(true)}
                data-testid="button-security"
              >
                <ShieldCheck className="w-4 h-4 mr-2" />
                Security
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowPasswordModal(true)}
              >
                <Key className="w-4 h-4 mr-2" />
                Change Password
              </Button>
              <Button variant="outline" onClick={handleLogout}>
                <LogOut className="w-4 h-4 mr-2" />
                Logout
              </Button>
            </div>
          </div>
        </div>
      </div>

      <SecurityDialog open={showSecurity} onClose={() => setShowSecurity(false)} email={adminEmail} />

      {/* Change Password Modal */}
      <ChangePasswordModal
        open={showPasswordModal}
        onClose={handlePasswordModalClose}
        required={passwordChangeRequired}
      />

      {/* Main Content */}
      <div className="container mx-auto px-4 py-8">
        {adminRole === "super_admin" && <AdminLockdown/>}
        {!!temporary.length&&<div className="mb-4"><TemporarySummary tools={temporary}/></div>}
        <AdminPermissions.Provider key={grantKey} value={grants}>
        {view.tab==="none" ? <Card className="p-6">{can("trivia")?"Your account has access to the trivia management API.":"No panel tools are assigned to this account."} Contact a super admin for access.</Card> :
        <Tabs value={view.tab} onValueChange={tab => setView({tab, deadline:'all'})} className="w-full">
          <TabsList className="mb-6 flex h-auto w-full flex-wrap justify-start gap-1">
            {can("cases") && <TabsTrigger value="moderation">Moderation</TabsTrigger>}
            {can("bans") && <TabsTrigger value="appeals">Ban appeals</TabsTrigger>}
            {can("bans") && <TabsTrigger value="approvals">Approvals</TabsTrigger>}
            {can("evidence") && <TabsTrigger value="quality">Quality reviews</TabsTrigger>}
            {adminRole === 'super_admin' && <TabsTrigger value="sign-ins">Sign-in alerts<SignInCount/></TabsTrigger>}
            {adminRole === 'super_admin' && <TabsTrigger value="sessions">Moderator sessions<InactivityCount/></TabsTrigger>}
            {adminRole === 'super_admin' && <TabsTrigger value="access">Moderator access<AccessReviewCount/></TabsTrigger>}
            {adminRole === 'super_admin' && <TabsTrigger value="accountability">Moderator accountability</TabsTrigger>}
            {adminRole === 'super_admin' && <TabsTrigger value="security-audit">Security audit</TabsTrigger>}
            {adminRole === 'super_admin' && <TabsTrigger value="staff-alerts">Staff alerts{view.tab!=="moderation" && view.tab!=="staff-alerts" && <StaffAlertCount/>}</TabsTrigger>}
            {can("cases") && <TabsTrigger value="reports" className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              User Reports
            </TabsTrigger>}
            {can("cases") && <TabsTrigger value="post-reports" className="flex items-center gap-2">
              <Flag className="w-4 h-4" />
              Post Reports
            </TabsTrigger>}
            {can("support") && <TabsTrigger value="bugs" className="flex items-center gap-2">
              <Bug className="w-4 h-4" />
              Bug Reports
            </TabsTrigger>}
            {can("support") && <TabsTrigger value="features" className="flex items-center gap-2">
              <Lightbulb className="w-4 h-4" />
              Features
            </TabsTrigger>}
            {can("support") && <TabsTrigger value="supportbot" className="flex items-center gap-2">
              <HelpCircle className="w-4 h-4" />
              SupportBot
            </TabsTrigger>}
            {can("investigations") && <TabsTrigger value="users" className="flex items-center gap-2">
              <Users className="w-4 h-4" />
              Users
            </TabsTrigger>}
            {can("cases") && <TabsTrigger value="posts" className="flex items-center gap-2">
              <FileText className="w-4 h-4" />
              Posts
            </TabsTrigger>}
            {can("settings") && <TabsTrigger value="invites" className="flex items-center gap-2">
              <Mail className="w-4 h-4" />
              Invites
            </TabsTrigger>}
            {can("settings") && <TabsTrigger value="joining" className="flex items-center gap-2" data-testid="tab-joining">
              <DoorOpen className="w-4 h-4" />
              Joining
            </TabsTrigger>}
          </TabsList>

          {can("cases") && view.tab !== 'moderation' && (
            <DeadlineAlerts onOpen={deadline => setView({tab:'moderation', deadline})} />
          )}
          {can("cases") && <TabsContent value="moderation">
            {can("bans") && <ApprovalNotice onOpen={()=>setView({tab:"approvals",deadline:"all"})}/>}
            {can("evidence") && adminRole === 'moderator' && <AssignedAlert onOpen={()=>setView({tab:"quality",deadline:"all",qualityStage:"approved"})}/>}
            {adminRole === 'super_admin' && <AccessAlertNotice onOpen={unreadAccess=>setView({tab:"access",deadline:"all",unreadAccess})}/>}
            {adminRole === 'super_admin' && <StaffAlertNotice onOpen={()=>setView({tab:'staff-alerts',deadline:'all'})}/>}
            {adminRole === 'super_admin' && <QualityAlert onOpen={qualityStage=>setView({tab:"quality",deadline:"all",qualityStage})}/>}
            <ModerationPanel openAppeals={can("bans")?()=>setView({tab:"appeals",deadline:"all"}):undefined} initialDeadline={view.deadline} canPause={adminRole === 'super_admin'} />
          </TabsContent>}
          {can("bans") && <TabsContent value="appeals"><BanAppealsQueue /></TabsContent>}
          {can("bans") && <TabsContent value="approvals"><Approvals superAdmin={adminRole === "super_admin"}/></TabsContent>}
          {can("evidence") && <TabsContent value="quality"><QualityReviews superAdmin={adminRole === 'super_admin'} initialStage={view.qualityStage}/></TabsContent>}
          {adminRole === 'super_admin' && <TabsContent value="sign-ins"><SignInAlerts sessions={()=>setView({tab:"sessions",deadline:"all"})}/></TabsContent>}
          {adminRole === 'super_admin' && <TabsContent value="sessions"><ModeratorSessions/></TabsContent>}
          {adminRole === 'super_admin' && <TabsContent value="access"><ModeratorAccess initialUnread={view.unreadAccess}/></TabsContent>}
          {adminRole === 'super_admin' && <TabsContent value="accountability"><ModeratorAccountability /></TabsContent>}
          {adminRole === 'super_admin' && <TabsContent value="security-audit"><SecurityAudit /></TabsContent>}
          {adminRole === 'super_admin' && <TabsContent value="staff-alerts"><StaffAlerts /></TabsContent>}
          {can("cases") && <TabsContent value="reports">
            <Card className="p-6">
              <ReportQueue />
            </Card>
          </TabsContent>}

          {can("cases") && <TabsContent value="post-reports">
            <Card className="p-6">
              <PostReportsQueue />
            </Card>
          </TabsContent>}

          {can("support") && <TabsContent value="bugs">
            <Card className="p-6">
              <BugReportsQueue />
            </Card>
          </TabsContent>}

          {can("support") && <TabsContent value="features">
            <Card className="p-6">
              <FeatureRequestsQueue />
            </Card>
          </TabsContent>}

          {can("support") && <TabsContent value="supportbot">
            <Card className="p-6">
              <SupportBotCounts />
            </Card>
          </TabsContent>}

          {can("investigations") && <TabsContent value="users">
            <Card className="p-6">
              <UserManagement />
            </Card>
          </TabsContent>}

          {can("cases") && <TabsContent value="posts">
            <Card className="p-6">
              <PostModeration />
            </Card>
          </TabsContent>}

          {can("settings") && <TabsContent value="invites">
            <Card className="p-6">
              <InviteRequestsQueue />
            </Card>
          </TabsContent>}

          {can("settings") && <TabsContent value="joining">
            <Card className="p-6">
              <div className="flex flex-col gap-6">
                <ServerIdentitySettings />
                <CityCapacitySettings />
                <JoiningSettings />
              </div>
            </Card>
          </TabsContent>}
        </Tabs>}
        </AdminPermissions.Provider>
      </div>
    </div>
  );
}
