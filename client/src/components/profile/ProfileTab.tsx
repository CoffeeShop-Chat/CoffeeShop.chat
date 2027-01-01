import { useState, useEffect, useRef } from 'react';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { AnalyticsConsentSwitch } from '@/components/AnalyticsConsent';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { StampAvatar } from '@/components/ui/StampAvatar';
import { MapPin, HelpCircle, FileText, LogOut, RefreshCw, Bell, Volume2, Mail, CheckCircle2, XCircle, Pencil, Check, Shield, ShieldAlert, Coins, Users, Download, Trash2, ChevronRight } from 'lucide-react';
import { signOutRisk, signOutDeletesAccount, notificationDescription, notificationsEnabledMessage, exportFileName } from '@/lib/accountCopy';
import { useLocation } from 'wouter';
import { beansFromCentibeans, fmt } from '@/lib/beansApi';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { apiRequest, ApiError } from '@/lib/queryClient';
import { takeLocationRequest } from '@/lib/profileSection';
import { IGNORED_QUERY_KEY, ignoredPeopleFrom, type IgnoredResponse } from '@/lib/ignoredPeople';
import { useUser } from '@/contexts/UserContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useGeolocation } from '@/hooks/useGeolocation';
import { generateUsername } from '@/lib/usernameGenerator';
import { useStartChat } from '@/hooks/useStartChat';
import { useToast } from '@/hooks/use-toast';
import { INTERESTS, AGE_RANGES, GENDERS } from '@shared/constants';
import {
  getNotificationSettings,
  saveNotificationSettings,
  isBrowserNotificationSupported,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  playNotificationSound
} from '@/lib/notificationSound';
import { enableWebPush, disableWebPush, isWebPushConfigured } from '@/lib/webPush';
import { LinkEmailModal } from './LinkEmailModal';
import { BadgeProgress } from '@/components/badges/BadgeProgress';
import { LocationSelectionModal } from '@/components/onboarding/LocationSelectionModal';

// Editorial section marker: "01 · about" eyebrow + display title + trailing rule
// (+ optional meta), matching the design's Section component.
function SectionHead({ eyebrow, title, meta }: { eyebrow: string; title: string; meta?: string }) {
  return (
    <div className="mb-1 flex items-baseline gap-2.5">
      <span className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">{eyebrow}</span>
      <h3 className="font-display text-2xl leading-none text-foreground">{title}</h3>
      <span className="h-px flex-1 bg-border" />
      {meta && <span className="font-mono text-[11px] text-muted-foreground">{meta}</span>}
    </div>
  );
}


export function ProfileTab() {
  const { user, setUser, logout, forgetSession, locationStatus, setLocationStatus } = useUser();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const { requestLocation } = useGeolocation();
  
  const privacyUrl = '/api/users/me/dm-privacy';
  const privacyKey = [privacyUrl, user?.id];
  const dmPrivacy = useQuery({
    queryKey: privacyKey, enabled: !!user, staleTime: 0,
    queryFn: async () => (await apiRequest('GET', privacyUrl)).json() as Promise<{ allowNewDms: boolean }>,
  });
  const savePrivacy = useMutation({
    mutationFn: async (allowNewDms: boolean) =>
      (await apiRequest('PUT', privacyUrl, { allowNewDms })).json(),
    onSuccess: value => queryClient.setQueryData(privacyKey, value),
    onError: () => toast({ title: 'Could not save message settings', variant: 'destructive' }),
  });
  const startChat = useStartChat();
  const [showSupport, setShowSupport] = useState(false);
  const support = useQuery<{ botId?: string; faqs: { question: string; answer: string }[] }>({
    queryKey: ["/api/support"], enabled: showSupport,
  });
  const openSupport = (bug = false) => {
    const id = support.data?.botId;
    if (!id) return;
    startChat.mutate(id, { onSuccess: () => {
      if (bug) sessionStorage.setItem("bug-report-chat", id);
    } });
  };

  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState({
    username: user?.username || '',
    ageRange: user?.ageRange || '',
    gender: user?.gender || '',
    bio: user?.bio || '',
    interests: user?.interests || []
  });
  const [cityModalOpen, setCityModalOpen] = useState(false);
  // Which of the three states the ACCOUNT is currently in (server truth, not local UI state).
  const locationChoice: 'gps' | 'city' | 'none' =
    user?.city ? 'city' : (user?.latitude != null && user?.longitude != null) ? 'gps' : 'none';

  // Notification settings
  const [notificationSettings, setNotificationSettings] = useState(getNotificationSettings());
  const [browserNotificationPermission, setBrowserNotificationPermission] = useState<NotificationPermission>(
    getBrowserNotificationPermission()
  );

  // Duplicate username dialog state
  const [showDuplicateUsernameDialog, setShowDuplicateUsernameDialog] = useState(false);

  // Email linking modal state
  const [showLinkEmailModal, setShowLinkEmailModal] = useState(false);
  const [emailCredential, setEmailCredential] = useState<any>(null);
  
  // Opened by "Change" on the feed: the location settings, not the top.
  const locationRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeLocationRequest()) locationRef.current?.scrollIntoView({ block: 'start' });
  }, []);

  // Save notification settings whenever they change
  useEffect(() => {
    saveNotificationSettings(notificationSettings);
  }, [notificationSettings]);

  // Fetch email credential status
  const { data: emailCredentialData, refetch: refetchEmailCredential } = useQuery({
    queryKey: ['/api/users/email-credential'],
    queryFn: async () => {
      const response = await apiRequest('GET', '/api/users/email-credential');
      return response.json();
    },
  });

  // Sign out / export / delete (pre-launch walkthrough, 2026-12-16): an
  // anonymous account is lost on sign-out, so warn first; and the Terms and
  // Privacy Policy promise "Export my data" and "Delete my account" here.
  const [signOutDialogOpen, setSignOutDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const signOutRiskLevel = signOutRisk(emailCredentialData);

  // The count beside "Ignored people" (same cache entry as the page and the Active tab).
  const { data: ignoredData } = useQuery({
    queryKey: IGNORED_QUERY_KEY,
    queryFn: async () => (await apiRequest('GET', '/api/users/ignored', undefined)).json() as Promise<IgnoredResponse>,
    enabled: !!user,
  });
  const ignoredCount = ignoredPeopleFrom(ignoredData).length;

  const handleSignOutClick = () => {
    if (signOutRiskLevel === 'none') {
      logout();
    } else {
      setSignOutDialogOpen(true);
    }
  };

  // "Sign out anyway". With no email linked nobody could sign back in, so the
  // account is deleted as well, which is what the warning says. The server has
  // the last word: it answers 409 HAS_EMAIL instead of deleting an account
  // that does have an email, and then this is a plain sign-out.
  const handleSignOutAnyway = async () => {
    if (!signOutDeletesAccount(emailCredentialData)) {
      setSignOutDialogOpen(false);
      logout();
      return;
    }
    setIsSigningOut(true);
    let deleted = false;
    try {
      await apiRequest('DELETE', '/api/users/me?onlyIfAnonymous=1');
      deleted = true;
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'HAS_EMAIL')) {
        setIsSigningOut(false);
        toast({ title: "Couldn't sign out", description: 'Nothing was changed. Check your connection and try again.', variant: 'destructive' });
        return;
      }
    }
    setSignOutDialogOpen(false);
    setIsSigningOut(false);
    // Deleted: the server ended the session with the account, so only this tab
    // is left to clear. Kept (it has an email after all): a plain sign-out.
    if (deleted) forgetSession();
    else await logout();
  };

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const response = await apiRequest('GET', '/api/users/me/export');
      const blob = new Blob([JSON.stringify(await response.json(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = exportFileName(user?.username ?? 'account');
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast({ title: 'Data exported', description: 'Your data was downloaded as a JSON file.' });
    } catch {
      toast({ title: "Couldn't export your data", description: 'Please try again.', variant: 'destructive' });
    } finally {
      setIsExporting(false);
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await apiRequest('DELETE', '/api/users/me');
      setDeleteDialogOpen(false);
      toast({ title: 'Account deleted', description: 'Your profile and your content have been removed.' });
      // The server ended the session and cleared the cookie with the account, so
      // a sign-out request now would only come back 401.
      forgetSession();
    } catch {
      toast({ title: "Couldn't delete your account", description: 'Nothing was deleted. Please try again.', variant: 'destructive' });
    } finally {
      setIsDeleting(false);
    }
  };

  // Resend verification email mutation
  const resendVerificationMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest('POST', '/api/users/resend-verification');
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Verification email sent",
        description: "Check your inbox for the verification link.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to send verification email",
        description: error.message || "Please try again",
        variant: "destructive",
      });
    },
  });

  // Update profile mutation
  const updateProfileMutation = useMutation({
    mutationFn: async (data: any) => {
      console.log('[PROFILE TAB] mutationFn called with data:', data);
      console.log('[PROFILE TAB] Sending PUT request to /api/users/profile');
      const response = await apiRequest('PUT', '/api/users/profile', data);
      console.log('[PROFILE TAB] Response status:', response.status);
      const result = await response.json();
      console.log('[PROFILE TAB] Response data:', result);
      return result;
    },
    onSuccess: (updatedUser) => {
      setUser(updatedUser);
      setIsEditing(false);
      queryClient.invalidateQueries({ queryKey: ['/api/users/active'] });
      toast({
        title: "Profile updated",
        description: "Your profile has been successfully updated."
      });
    },
    onError: (error: any) => {
      console.error('Update profile error:', error);
      console.error('Error message:', error.message);

      // Check if this is a duplicate username error
      // Error format from apiRequest: "409: Username already taken"
      const isDuplicateUsername =
        error.message?.includes('409') ||
        error.message?.includes('Username already taken') ||
        error.message?.toLowerCase().includes('duplicate') ||
        error.message?.includes('DUPLICATE_USERNAME');

      if (isDuplicateUsername) {
        setShowDuplicateUsernameDialog(true);
      } else {
        toast({
          title: "Update failed",
          description: error.message,
          variant: "destructive"
        });
      }
    }
  });

  // Three-state location control: writes GPS / City / Anywhere through PATCH /api/users/me.
  const savingLocation = locationStatus === "pending";
  const locationError = typeof locationStatus === "object" ? locationStatus.error : undefined;
  const locationPatchMutation = useMutation({
    onMutate: () => setLocationStatus("pending"),
    mutationFn: async (patch: Record<string, number | string | null>) => {
      const response = await apiRequest('PATCH', '/api/users/me', patch);
      return response.json();
    },
    onSuccess: (updatedUser) => {
      queryClient.cancelQueries({ queryKey: ['/api/users/active'] });
      queryClient.cancelQueries({ queryKey: ['/api/posts'] });
      setUser({ ...user!, ...updatedUser });
      setLocationStatus("ready");
      setCityModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['/api/users/active'] });
      queryClient.invalidateQueries({ queryKey: ['/api/posts'] });
      toast({ title: "Location updated", description: "Your next post will use this location." });
    },
    onError: (error: Error) => {
      const message = error.message.replace(/^\d+: /, "");
      setLocationStatus({ error: `Could not confirm your new location. ${message}` });
    }
  });

  const chooseGps = async () => {
    setLocationStatus("pending");
    const coords = await requestLocation();
    if (!coords) {
      setLocationStatus({ error: "GPS unavailable. Check location permissions or choose a city." });
      return;
    }
    locationPatchMutation.mutate({ ...coords, city: null, country: null });
  };
  const chooseCity = (country: string, city: string) => {
    locationPatchMutation.mutate({ city, country });
  };
  const chooseAnywhere = () => {
    locationPatchMutation.mutate({ latitude: null, longitude: null, city: null, country: null });
  };

  const handleSaveProfile = () => {
    console.log('[PROFILE TAB] Saving profile with formData:', formData);
    console.log('[PROFILE TAB] Current user username:', user?.username);
    console.log('[PROFILE TAB] FormData username:', formData.username);
    console.log('[PROFILE TAB] Are they equal?', formData.username === user?.username);
    updateProfileMutation.mutate(formData);
  };

  const handleCancelEdit = () => {
    setFormData({
      username: user?.username || '',
      ageRange: user?.ageRange || '',
      gender: user?.gender || '',
      bio: user?.bio || '',
      interests: user?.interests || []
    });
    setIsEditing(false);
  };

  const toggleInterest = (interest: string) => {
    const currentInterests = formData.interests;
    const newInterests = currentInterests.includes(interest)
      ? currentInterests.filter(i => i !== interest)
      : currentInterests.length < 5 
        ? [...currentInterests, interest]
        : currentInterests;
    
    setFormData(prev => ({ ...prev, interests: newInterests }));
  };

  const wordCount = formData.bio.trim().split(/\s+/).filter(word => word.length > 0).length;

  if (!user) return null;

  return (
    <div className="px-5 pt-5 pb-10 space-y-5">
      {/* Identity card */}
      <div className="rounded-xl border border-border bg-card p-4 text-center">
        <div className="mb-2.5 flex justify-center">
          <StampAvatar seed={user.username} size="lg" />
        </div>
        <h2 className="font-display text-4xl leading-none text-foreground">
          {(() => {
            const m = user.username.match(/^(.*?)(\d+)$/);
            return m
              ? <>{m[1]}<span className="text-[0.6em] text-muted-foreground">{m[2]}</span></>
              : user.username;
          })()}
        </h2>
        <p className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
          Member since {new Date(user.createdAt!).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
        </p>
        <div className="mt-3.5 flex justify-center">
          <Button
            onClick={() => {
              if (isEditing) {
                handleCancelEdit();
              } else {
                setIsEditing(true);
              }
            }}
            variant={isEditing ? "outline" : "default"}
            className={isEditing ? '' : 'gap-1.5 bg-primary text-primary-foreground hover:bg-crema-deep'}
          >
            {isEditing ? 'Cancel' : <><Pencil className="h-3.5 w-3.5" /> Edit profile</>}
          </Button>
        </div>
      </div>

      {/* Trivia badges */}
      <BadgeProgress onRegister={() => setShowLinkEmailModal(true)} />

      {/* Profile Settings */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <SectionHead eyebrow="01 · about" title="Profile" />

          <div className="space-y-4">
            <div>
              <Label htmlFor="username">Username</Label>
              <div className="flex space-x-2">
                <Input
                  id="username"
                  value={formData.username}
                  onChange={(e) => setFormData(prev => ({ ...prev, username: e.target.value }))}
                  disabled={!isEditing}
                />
                {isEditing && (
                  <Button
                    aria-label="Generate a new username"
                    variant="outline"
                    size="icon"
                    onClick={() => setFormData(prev => ({ ...prev, username: generateUsername() }))}
                  >
                    <RefreshCw className="w-4 h-4" />
                  </Button>
                )}

              </div>
            </div>

            <div>
              <Label htmlFor="ageRange">Age Range</Label>
              <Select 
                value={formData.ageRange} 
                onValueChange={(value) => setFormData(prev => ({ ...prev, ageRange: value }))}
                disabled={!isEditing}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select Age Range" />
                </SelectTrigger>
                <SelectContent>
                  {AGE_RANGES.map(range => (
                    <SelectItem key={range} value={range}>{range}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="gender">Gender</Label>
              <Select 
                value={formData.gender} 
                onValueChange={(value) => setFormData(prev => ({ ...prev, gender: value }))}
                disabled={!isEditing}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select Gender" />
                </SelectTrigger>
                <SelectContent>
                  {GENDERS.map(g => (
                    <SelectItem key={g} value={g}>{g}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="bio">Bio (20 words max)</Label>
              <Textarea
                id="bio"
                value={formData.bio}
                onChange={(e) => setFormData(prev => ({ ...prev, bio: e.target.value }))}
                disabled={!isEditing}
                className="resize-none"
                rows={3}
              />
              <p className="text-xs text-muted-foreground mt-1">{wordCount}/20 words</p>
            </div>

            <div>
              <Label>Interests</Label>
              <div className="mt-3 flex flex-wrap gap-2">
                {INTERESTS.map(interest => {
                  const on = formData.interests.includes(interest);
                  return (
                    <button
                      key={interest}
                      type="button"
                      onClick={() => isEditing && toggleInterest(interest)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
                        on ? 'border-transparent bg-secondary text-secondary-foreground' : 'border-border text-foreground'
                      } ${isEditing ? 'cursor-pointer hover:border-muted-foreground' : 'pointer-events-none'}`}
                    >
                      {interest}
                      {on && <Check className="h-3 w-3" />}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 font-mono text-[11px] text-muted-foreground">
                {formData.interests.length}/5 selected
              </p>
            </div>

            {isEditing && (
              <div className="flex space-x-2">
                <Button onClick={handleSaveProfile} disabled={updateProfileMutation.isPending}>
                  Save Changes
                </Button>
                <Button variant="outline" onClick={handleCancelEdit}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Email Authentication */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <SectionHead eyebrow="02 · recovery" title="Email" />

          <div className="space-y-4">
            {emailCredentialData?.hasEmail ? (
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Mail className="w-4 h-4 text-muted-foreground" />
                    <div>
                      <p className="font-medium text-foreground">{emailCredentialData.email}</p>
                      <p className="text-sm text-muted-foreground">
                        {emailCredentialData.hasPassword ? 'Password authentication' : 'Passwordless (magic link only)'}
                      </p>
                    </div>
                  </div>
                  {emailCredentialData.emailVerified ? (
                    <span className="inline-flex items-center rounded-full bg-success px-2 py-0.5 text-xs text-primary-foreground">
                      <CheckCircle2 className="w-3 h-3 mr-1" />
                      Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-warn px-2 py-0.5 text-xs text-warn">
                      <XCircle className="w-3 h-3 mr-1" />
                      Not Verified
                    </span>
                  )}
                </div>

                {!emailCredentialData.emailVerified && (
                  <div className="rounded-lg border border-warn bg-warn/10 p-3">
                    <p className="mb-2 text-sm text-foreground">
                      Your email is not verified. Check your inbox for the verification link.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => resendVerificationMutation.mutate()}
                      disabled={resendVerificationMutation.isPending}
                    >
                      {resendVerificationMutation.isPending ? 'Sending...' : 'Resend Verification Email'}
                    </Button>
                  </div>
                )}

                {emailCredentialData.emailVerified && (
                  <div className="rounded-lg border border-primary bg-accent p-3">
                    <p className="text-sm text-foreground">
                      You can now use your email to log in from other devices!
                    </p>
                  </div>
                )}
              </>
            ) : (
              <>
                {/* Neutral on purpose: in crema it read like an error (design option A, 2026-12-16). */}
                <div className="rounded-lg border border-border bg-background p-3">
                  <div className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">Optional</div>
                  <p className="mt-1.5 text-sm text-foreground">
                    Link an email and you can sign in from another device — still anonymous to others.
                  </p>
                </div>
                <Button
                  variant="default"
                  onClick={() => setShowLinkEmailModal(true)}
                  className="w-full gap-2 bg-primary text-primary-foreground hover:bg-crema-deep"
                >
                  <Mail className="w-4 h-4" />
                  Link an email
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Location Settings */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <SectionHead eyebrow="03 · privacy" title="Direct messages" />
          <div className="flex items-center justify-between gap-4">
            <div>
              <label className="font-medium" htmlFor="allow-new-dms">Allow new direct messages</label>
              <p className="text-sm text-muted-foreground" id="dm-help">
                Turn this off so only people you’ve messaged can reply. Support and game bots still work.
              </p>
            </div>
            {dmPrivacy.isError ? (
              <Button size="sm" variant="outline" onClick={() => dmPrivacy.refetch()}>Retry</Button>
            ) : (
              <Switch id="allow-new-dms" aria-describedby="dm-help"
                checked={dmPrivacy.data?.allowNewDms ?? false}
                disabled={!dmPrivacy.data || savePrivacy.isPending}
                onCheckedChange={value => savePrivacy.mutate(value)} />
            )}
          </div>
          {/* The only way back from an ignore: the person is gone from every other screen. */}
          <button
            type="button"
            className="flex w-full items-center gap-2.5 border-t pt-4 text-left"
            onClick={() => setLocation('/ignored')}
            data-testid="button-ignored-people"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-medium">Ignored people</span>
              <span className="block text-sm text-muted-foreground">You don’t see them, and they can’t message you.</span>
            </span>
            {ignoredCount > 0 && <span className="flex-none font-mono text-[11px] text-muted-foreground">{ignoredCount}</span>}
            <ChevronRight className="h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
          </button>
          <h3 ref={locationRef} className="scroll-mt-20 font-semibold border-t pt-4">Location</h3>
          {locationError && !cityModalOpen && <p role="alert" className="text-sm text-destructive">{locationError}</p>}
          
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Where your posts live and who you meet nearby. Your existing posts stay in
              the location they were posted from — only future posts and discovery change.
            </p>
            <div className="grid grid-cols-3 gap-2">
              <Button
                variant={locationChoice === 'gps' ? 'default' : 'outline'}
                disabled={savingLocation}
                onClick={chooseGps}
              >
                GPS
              </Button>
              <Button
                variant={locationChoice === 'city' ? 'default' : 'outline'}
                disabled={savingLocation}
                onClick={() => setCityModalOpen(true)}
              >
                City
              </Button>
              <Button
                variant={locationChoice === 'none' ? 'default' : 'outline'}
                disabled={savingLocation}
                onClick={chooseAnywhere}
              >
                Anywhere
              </Button>
            </div>

            <div className="rounded-xl border border-border bg-muted p-4">
              <div className="flex items-center space-x-2">
                <MapPin className="w-4 h-4 text-primary" />
                <span className="font-medium text-foreground">Current Location</span>
              </div>
              <p className="text-sm text-muted-foreground mt-1">
                {locationChoice === 'city'
                  ? `Discoverable in ${user?.city}${user?.country ? `, ${user.country}` : ''}`
                  : locationChoice === 'gps'
                    ? "Discoverable to people within 50km"
                    : "Anywhere on earth — your posts go to the global feed"}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <LocationSelectionModal
        isOpen={cityModalOpen}
        onClose={() => setCityModalOpen(false)}
        pending={savingLocation}
        error={locationError && `${locationError} Last confirmed location — ${user?.city || (locationChoice === "gps" ? "GPS" : "Anywhere")}.`}
        onSelect={chooseCity}
      />

      {/* App Settings */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <SectionHead eyebrow="04 · app" title="Settings" />
          
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Volume2 className="w-4 h-4 text-muted-foreground" />
                <div>
                  <p className="font-medium text-foreground">Message Sound</p>
                  <p className="text-sm text-muted-foreground">Play sound when receiving messages</p>
                </div>
              </div>
              <Switch
                aria-label="Message sound"
                checked={notificationSettings.soundEnabled}
                onCheckedChange={(checked) => {
                  setNotificationSettings(prev => ({ ...prev, soundEnabled: checked }));
                  if (checked) {
                    playNotificationSound(); // Test the sound
                  }
                }}
                data-testid="switch-message-sound"
              />
            </div>

            <AnalyticsConsentSwitch />

            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Bell className="w-4 h-4 text-muted-foreground" />
                <div>
                  <p className="font-medium text-foreground">Browser Notifications</p>
                  <p className="text-sm text-muted-foreground">
                    {notificationDescription({
                      supported: isBrowserNotificationSupported(),
                      permission: browserNotificationPermission,
                      pushConfigured: isWebPushConfigured(),
                    })}
                  </p>
                </div>
              </div>
              <Switch
                aria-label="Browser notifications"
                checked={notificationSettings.pushEnabled && browserNotificationPermission === 'granted'}
                onCheckedChange={async (checked) => {
                  if (checked) {
                    let granted = browserNotificationPermission === 'granted';
                    if (!granted) {
                      const permission = await requestBrowserNotificationPermission();
                      setBrowserNotificationPermission(permission);
                      granted = permission === 'granted';
                    }
                    if (granted) {
                      setNotificationSettings(prev => ({ ...prev, pushEnabled: true }));
                      await enableWebPush(); // no-op unless web push is configured
                      toast({
                        title: "Notifications enabled",
                        description: notificationsEnabledMessage(isWebPushConfigured()),
                      });
                    } else {
                      toast({
                        title: "Permission denied",
                        description: "Please enable notifications in your browser settings.",
                        variant: "destructive"
                      });
                    }
                  } else {
                    setNotificationSettings(prev => ({ ...prev, pushEnabled: false }));
                    await disableWebPush();
                  }
                }}
                disabled={!isBrowserNotificationSupported() || browserNotificationPermission === 'denied'}
                data-testid="switch-browser-notifications"
              />
            </div>

            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium text-foreground">Dark Mode</p>
                <p className="text-sm text-muted-foreground">Use dark theme</p>
              </div>
              <Switch
                aria-label="Dark mode"
                checked={theme === 'dark'}
                onCheckedChange={(checked) => setTheme(checked ? 'dark' : 'light')}
                data-testid="switch-dark-mode"
              />
            </div>

            <Button
              variant="ghost"
              className="w-full justify-start p-3"
              onClick={() => setLocation('/friends')}
              data-testid="button-friends"
            >
              <Users className="w-4 h-4 mr-3" />
              <span className="flex-1 text-left">Friends</span>
            </Button>

            {/* Beans are earn-only (never sold): a read-only balance row, not a link. */}
            <div className="flex w-full items-center p-3 text-sm font-medium" data-testid="row-bean-balance">
              <Coins className="w-4 h-4 mr-3" />
              <span className="flex-1 text-left">
                Beans
                <span className="block text-xs font-normal text-muted-foreground">
                  Earned in verified ranked mobile duels
                </span>
              </span>
              <span className="font-mono text-sm text-muted-foreground">
                {fmt(beansFromCentibeans(user?.beanBalance ?? 0))} Beans
              </span>
            </div>

            <Button
              variant="ghost"
              className="w-full justify-start p-3"
              aria-expanded={showSupport}
              onClick={() => setShowSupport(open => !open)}
            >
              <HelpCircle className="w-4 h-4 mr-3" />
              Help & Support
            </Button>
            {showSupport && (
              <div className="space-y-3 rounded-xl border p-3 text-sm">
                {support.isLoading && <p>Loading help…</p>}
                {support.data?.botId && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={startChat.isPending} onClick={() => openSupport()}>Ask SupportBot</Button>
                    <Button size="sm" variant="outline" disabled={startChat.isPending} onClick={() => openSupport(true)}>Report a bug</Button>
                  </div>
                )}
                {support.data && <details>
                  <summary className="cursor-pointer font-medium">Frequently asked questions</summary>
                  {support.data.faqs.map(({ question, answer }) => (
                    <details key={question} className="mt-3">
                      <summary className="cursor-pointer">{question}</summary>
                      <p className="pt-2 text-muted-foreground">{answer}</p>
                    </details>
                  ))}
                </details>}
                {support.isError && <p>Help is temporarily unavailable. You can still email support.</p>}
                <a href="mailto:support@coffeeshop.chat" className="block text-primary underline">Email support</a>
              </div>
            )}

            <Button 
              variant="ghost" 
              className="w-full justify-start p-3"
              onClick={() => window.open('/terms', '_blank')}
            >
              <FileText className="w-4 h-4 mr-3" />
              Terms of Service
            </Button>

            <Button
              variant="ghost"
              className="w-full justify-start p-3"
              onClick={() => window.open('/privacy', '_blank')}
            >
              <Shield className="w-4 h-4 mr-3" />
              Privacy Policy
            </Button>

            <Button
              variant="ghost"
              className="w-full justify-start p-3"
              onClick={() => window.open('/child-safety', '_blank')}
            >
              <ShieldAlert className="w-4 h-4 mr-3" />
              Child Safety Policy
            </Button>

            <Button
              variant="ghost"
              className="w-full justify-start p-3"
              onClick={handleExport}
              disabled={isExporting}
            >
              <Download className="w-4 h-4 mr-3" />
              {isExporting ? 'Exporting…' : 'Export my data'}
            </Button>

            <Button
              variant="ghost"
              className="w-full justify-start p-3 text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={handleSignOutClick}
            >
              <LogOut className="w-4 h-4 mr-3" />
              Sign out
            </Button>

            <Button
              variant="ghost"
              className="w-full justify-start p-3 text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={() => setDeleteDialogOpen(true)}
            >
              <Trash2 className="w-4 h-4 mr-3" />
              Delete my account
            </Button>
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={signOutDialogOpen} onOpenChange={(open) => { if (!isSigningOut) setSignOutDialogOpen(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {signOutRiskLevel === 'anonymous' ? "You can't sign back in to this account" : 'Verify your email first'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {signOutRiskLevel === 'anonymous'
                ? `${user?.username ?? 'This account'} has no email linked, so it exists only in this browser. If you sign out, it — with your chats, friends and duels — is gone for good. Link an email first to keep it.`
                : "Your email isn't verified yet, so you can't sign back in with it. Verify it from the link we emailed you before signing out, or you may lose this account."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSigningOut}>Stay signed in</AlertDialogCancel>
            {signOutRiskLevel === 'anonymous' && (
              <Button variant="outline" disabled={isSigningOut} onClick={() => { setSignOutDialogOpen(false); setShowLinkEmailModal(true); }}>
                Link an email
              </Button>
            )}
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isSigningOut}
              // Stay open until the server has answered: a failure must be seen.
              onClick={(event) => { event.preventDefault(); handleSignOutAnyway(); }}
            >
              {isSigningOut ? 'Signing out…' : 'Sign out anyway'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteDialogOpen} onOpenChange={(open) => { if (!isDeleting) setDeleteDialogOpen(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes {user?.username ?? 'your account'} — your profile, posts, comments, chats, friends,
              duels and Beans. It can't be undone. Copies in our rotating backups are gone within 30 days.
              If something of yours was reported, a copy of the reported material is kept for safety review, as the{' '}
              <a href="/privacy" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Privacy Policy</a>{' '}
              describes. Want a copy first? Use "Export my data".
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Keep my account</AlertDialogCancel>
            <Button variant="destructive" onClick={handleDelete} disabled={isDeleting}>
              {isDeleting ? 'Deleting…' : 'Delete forever'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Editorial version footer (handoff copy.md) */}
      <p className="pt-1 pb-2 text-center font-mono text-[10px] uppercase tracking-cap text-muted-foreground">
        v0.4.2 · anonymous café · 2026
      </p>

      {/* Duplicate Username Dialog */}
      <AlertDialog open={showDuplicateUsernameDialog} onOpenChange={setShowDuplicateUsernameDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Username Already Used</AlertDialogTitle>
            <AlertDialogDescription>
              Username has already been used, pick a new one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              setShowDuplicateUsernameDialog(false);
              // Reset username to original value
              setFormData(prev => ({ ...prev, username: user?.username || '' }));
            }}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              setShowDuplicateUsernameDialog(false);
              // Clear username field to let user try a different name
              setFormData(prev => ({ ...prev, username: '' }));
            }}>
              Try Again
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Link Email Modal */}
      <LinkEmailModal
        open={showLinkEmailModal}
        onOpenChange={(open) => {
          setShowLinkEmailModal(open);
          // Refetch email credential when modal closes
          if (!open) {
            refetchEmailCredential();
          }
        }}
      />
    </div>
  );
}
