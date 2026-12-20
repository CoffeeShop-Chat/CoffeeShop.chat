import BanAppealsQueue from "../components/admin/BanAppealsQueue";
import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { Card } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Shield, Users, FileText, AlertTriangle, LogOut, Key, Flag, Bug, Lightbulb, Mail, DoorOpen, ShieldCheck } from 'lucide-react';
import { apiRequest, setAdminCsrfTokenGetter, setAdminCsrfTokenRefresher } from '../lib/queryClient';
import { DeadlineAlerts } from '../components/admin/ReviewDeadlines';
import type { DeadlineFilter } from '@shared/moderation';
import ModerationPanel from '../components/admin/ModerationPanel';
import ModeratorAccountability from '../components/admin/ModeratorAccountability';
import ReportQueue from '../components/admin/ReportQueue';
import UserManagement from '../components/admin/UserManagement';
import PostModeration from '../components/admin/PostModeration';
import PostReportsQueue from '../components/admin/PostReportsQueue';
import ChangePasswordModal from '../components/admin/ChangePasswordModal';
import SecurityDialog from '../components/admin/twoStep/SecurityDialog';
import BugReportsQueue from '../components/admin/BugReportsQueue';
import FeatureRequestsQueue from '../components/admin/FeatureRequestsQueue';
import InviteRequestsQueue from '../components/admin/InviteRequestsQueue';
import CityCapacitySettings from '../components/admin/CityCapacitySettings';
import JoiningSettings from '../components/admin/JoiningSettings';
import ServerIdentitySettings from '../components/admin/ServerIdentitySettings';
import { adminPanelUrl } from '@/lib/adminPanelPath';
import { reloadIfUpdated } from '@/lib/appBuild';

export default function AdminPanel() {
  const [location, setLocation] = useLocation();
  const [view, setView] = useState<{tab:string; deadline:DeadlineFilter}>({tab:'moderation', deadline:'all'});
  const [isAdmin, setIsAdmin] = useState(false);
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

      setIsAdmin(true);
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
      {/* Header */}
      <div className="border-b border-border bg-card">
        <div className="container mx-auto px-4 py-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-secondary font-display text-xl text-secondary-foreground">c</span>
              <div>
                <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">—— staff entrance ——</div>
                <h1 className="font-display text-3xl leading-none">Mind the room.</h1>
                <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                  {adminEmail} · {adminRole === 'super_admin' ? 'super admin' : 'moderator'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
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
        <Tabs value={view.tab} onValueChange={tab => setView({tab, deadline:'all'})} className="w-full">
          <TabsList className="mb-6 flex h-auto w-full flex-wrap justify-start gap-1">
            <TabsTrigger value="moderation">Moderation</TabsTrigger>
            <TabsTrigger value="appeals">Ban appeals</TabsTrigger>
            {adminRole === 'super_admin' && <TabsTrigger value="accountability">Moderator accountability</TabsTrigger>}
            <TabsTrigger value="reports" className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              User Reports
            </TabsTrigger>
            <TabsTrigger value="post-reports" className="flex items-center gap-2">
              <Flag className="w-4 h-4" />
              Post Reports
            </TabsTrigger>
            <TabsTrigger value="bugs" className="flex items-center gap-2">
              <Bug className="w-4 h-4" />
              Bug Reports
            </TabsTrigger>
            <TabsTrigger value="features" className="flex items-center gap-2">
              <Lightbulb className="w-4 h-4" />
              Features
            </TabsTrigger>
            <TabsTrigger value="users" className="flex items-center gap-2">
              <Users className="w-4 h-4" />
              Users
            </TabsTrigger>
            <TabsTrigger value="posts" className="flex items-center gap-2">
              <FileText className="w-4 h-4" />
              Posts
            </TabsTrigger>
            <TabsTrigger value="invites" className="flex items-center gap-2">
              <Mail className="w-4 h-4" />
              Invites
            </TabsTrigger>
            <TabsTrigger value="joining" className="flex items-center gap-2" data-testid="tab-joining">
              <DoorOpen className="w-4 h-4" />
              Joining
            </TabsTrigger>
          </TabsList>

          {view.tab !== 'moderation' && (
            <DeadlineAlerts onOpen={deadline => setView({tab:'moderation', deadline})} />
          )}
          <TabsContent value="moderation">
            <ModerationPanel openAppeals={()=>setView({tab:"appeals",deadline:"all"})} initialDeadline={view.deadline} canPause={adminRole === 'super_admin'} />
          </TabsContent>
          <TabsContent value="appeals"><BanAppealsQueue /></TabsContent>
          {adminRole === 'super_admin' && <TabsContent value="accountability"><ModeratorAccountability /></TabsContent>}
          <TabsContent value="reports">
            <Card className="p-6">
              <ReportQueue />
            </Card>
          </TabsContent>

          <TabsContent value="post-reports">
            <Card className="p-6">
              <PostReportsQueue />
            </Card>
          </TabsContent>

          <TabsContent value="bugs">
            <Card className="p-6">
              <BugReportsQueue />
            </Card>
          </TabsContent>

          <TabsContent value="features">
            <Card className="p-6">
              <FeatureRequestsQueue />
            </Card>
          </TabsContent>

          <TabsContent value="users">
            <Card className="p-6">
              <UserManagement />
            </Card>
          </TabsContent>

          <TabsContent value="posts">
            <Card className="p-6">
              <PostModeration />
            </Card>
          </TabsContent>

          <TabsContent value="invites">
            <Card className="p-6">
              <InviteRequestsQueue />
            </Card>
          </TabsContent>

          <TabsContent value="joining">
            <Card className="p-6">
              <div className="flex flex-col gap-6">
                <ServerIdentitySettings />
                <JoiningSettings />
                <CityCapacitySettings />
              </div>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
