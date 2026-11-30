import { useState, useEffect } from 'react';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { StampAvatar } from '@/components/ui/StampAvatar';
import { MapPin, HelpCircle, FileText, LogOut, RefreshCw, Bell, Volume2, Mail, CheckCircle2, XCircle, Pencil, Check, Shield, ShieldAlert, Coins, Users } from 'lucide-react';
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
import { apiRequest } from '@/lib/queryClient';
import { useUser } from '@/contexts/UserContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useGeolocation } from '@/hooks/useGeolocation';
import { generateUsername } from '@/lib/usernameGenerator';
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
import { enableWebPush, disableWebPush } from '@/lib/webPush';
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

// Stable 3-digit member serial derived from the user id (editorial "№037" stamp).
function memberSerial(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return String((h % 900) + 100);
}

export function ProfileTab() {
  const { user, setUser, logout } = useUser();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const { requestLocation, hasLocation, latitude, longitude } = useGeolocation();
  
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
    user?.city ? 'city' : (user?.latitude && user?.longitude) ? 'gps' : 'none';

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
  const locationPatchMutation = useMutation({
    mutationFn: async (patch: Record<string, number | string | null>) => {
      const response = await apiRequest('PATCH', '/api/users/me', patch);
      return response.json();
    },
    onSuccess: (updatedUser) => {
      setUser({ ...user!, ...updatedUser });
      queryClient.invalidateQueries({ queryKey: ['/api/users/active'] });
      queryClient.invalidateQueries({ queryKey: ['/api/posts'] });
      toast({ title: "Location updated", description: "Your location has been updated successfully." });
    },
    onError: (error: any) => {
      toast({ title: "Location update failed", description: error.message, variant: "destructive" });
    }
  });

  const chooseGps = async () => {
    await requestLocation();
    if (hasLocation && latitude && longitude) {
      locationPatchMutation.mutate({ latitude, longitude, city: null, country: null });
    }
  };
  const chooseCity = (country: string, city: string) => {
    setCityModalOpen(false);
    // Coords OMITTED on purpose — the server fills the city's spoofed
    // coordinates only when the body carries none (explicit nulls would
    // clobber them: the handler's coord branches run after its city branch).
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
          Member №{memberSerial(user.id ?? user.username)} · est.{' '}
          {new Date(user.createdAt!).toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: '2-digit' }).replace(/\//g, '·')}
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
                <div className="rounded-lg border border-primary bg-accent p-3">
                  <p className="mb-2 text-sm text-accent-foreground">
                    <span className="font-display text-[15px] text-foreground">Optional.</span> Link an email and you can sign in from another device — still anonymous to others.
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
          <SectionHead eyebrow="03 · privacy" title="Location" />
          
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Where your posts live and who you meet nearby. Your existing posts stay in
              the location they were posted from — only future posts and discovery change.
            </p>
            <div className="grid grid-cols-3 gap-2">
              <Button
                variant={locationChoice === 'gps' ? 'default' : 'outline'}
                disabled={locationPatchMutation.isPending}
                onClick={chooseGps}
              >
                GPS
              </Button>
              <Button
                variant={locationChoice === 'city' ? 'default' : 'outline'}
                disabled={locationPatchMutation.isPending}
                onClick={() => setCityModalOpen(true)}
              >
                City
              </Button>
              <Button
                variant={locationChoice === 'none' ? 'default' : 'outline'}
                disabled={locationPatchMutation.isPending}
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

            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Bell className="w-4 h-4 text-muted-foreground" />
                <div>
                  <p className="font-medium text-foreground">Browser Notifications</p>
                  <p className="text-sm text-muted-foreground">
                    {!isBrowserNotificationSupported() 
                      ? 'Not supported in your browser'
                      : browserNotificationPermission === 'granted'
                      ? 'Notify me of new messages, even when this tab is closed'
                      : browserNotificationPermission === 'denied'
                      ? 'Permission denied - enable in browser settings'
                      : 'Request permission to show notifications'
                    }
                  </p>
                </div>
              </div>
              <Switch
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
                        description: "You'll be notified of new messages, even when this tab is closed."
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
                  Earned by winning duels in the mobile app
                </span>
              </span>
              <span className="font-mono text-sm text-muted-foreground">
                {fmt(beansFromCentibeans(user?.beanBalance ?? 0))} Beans
              </span>
            </div>

            <Button
              variant="ghost"
              className="w-full justify-start p-3"
              onClick={() => window.location.href = 'mailto:support@coffeeshop.chat'}
            >
              <HelpCircle className="w-4 h-4 mr-3" />
              Help & Support
            </Button>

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
              className="w-full justify-start p-3 text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={logout}
            >
              <LogOut className="w-4 h-4 mr-3" />
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>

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
