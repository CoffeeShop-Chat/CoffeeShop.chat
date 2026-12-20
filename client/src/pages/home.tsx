import { useState, Suspense } from 'react';
import { lazyWithReload } from '@/lib/lazyWithReload';
import { useMutation } from '@tanstack/react-query';
import { isJoinRefused, type JoinPass } from '@/lib/joinPolicy';
import { useUser } from '@/contexts/UserContext';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { BrandedLoader } from '@/components/ui/BrandedLoader';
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

// Lazy load onboarding and main app components
const LandingPage = lazyWithReload(() => import('@/components/onboarding/LandingPage').then(m => ({ default: m.LandingPage })));
const OnboardingFlow = lazyWithReload(() => import('@/components/onboarding/OnboardingFlow').then(m => ({ default: m.OnboardingFlow })));
const MainApp = lazyWithReload(() => import('@/components/main/MainApp').then(m => ({ default: m.MainApp })));

export default function Home() {
  const { user, setUser, setSessionToken, authReady } = useUser();
  const { toast } = useToast();
  const [landingData, setLandingData] = useState<{
    username: string;
    ageRange?: string;
    gender?: string;
    lookingFor?: string;
    interests: string[];
    ageAttested: boolean;
    inviteCode?: string;
    joinLatitude?: number;
    joinLongitude?: number;
  } | null>(null);
  const [showDuplicateUsernameDialog, setShowDuplicateUsernameDialog] = useState(false);
  // Lifted from LandingPage so cancel/409-retry (which unmount LandingPage) don't
  // lose the pass the newcomer already earned (validated code or nearby position).
  const [joinPass, setJoinPass] = useState<JoinPass | null>(null);

  const createAnonymousUserMutation = useMutation({
    mutationFn: async (userData: {
      username: string;
      ageRange?: string;
      gender?: string;
      bio?: string;
      interests: string[];
      latitude?: number | null;
      longitude?: number | null;
      country?: string | null;
      city?: string | null;
      inviteCode?: string;
      joinLatitude?: number;
      joinLongitude?: number;
      ageAttested: boolean;
    }) => {
      const response = await apiRequest('POST', '/api/users/anonymous', userData);
      return response.json();
    },
    onSuccess: (data) => {
      // Save to localStorage immediately before state updates to avoid race condition
      localStorage.setItem('sessionToken', data.sessionToken);
      localStorage.setItem('user', JSON.stringify(data.user));
      
      setUser(data.user);
      setSessionToken(data.sessionToken);
      setLandingData(null);
      setJoinPass(null);
    },
    onError: (error: any, variables) => {
      console.error('Create user error:', error);
      console.error('Error message:', error.message);

      // Check if this is a duplicate username error
      // Error format from apiRequest: "409: Username already taken"
      const isDuplicateUsername =
        error.message?.includes('409') ||
        error.message?.includes('Username already taken') ||
        error.message?.toLowerCase().includes('duplicate') ||
        error.message?.includes('DUPLICATE_USERNAME');

      // The server refused the joining rule at creation time (a code claimed or
      // revoked since validation, or the position no longer inside the radius):
      // clear the lifted pass + landing data so the join gate re-shows.
      const joinRefused = isJoinRefused(error.message);

      if (isDuplicateUsername) {
        setShowDuplicateUsernameDialog(true);
      } else if (joinRefused) {
        const usedCode = !!variables.inviteCode;
        setJoinPass(null);
        setLandingData(null);
        toast({
          title: usedCode ? "Invite code no longer valid" : "Couldn't confirm you can join",
          description: usedCode
            ? "That code has already been used or revoked. Please enter a different code."
            : "We couldn't confirm you are near the venue. Please check your location again.",
          variant: "destructive"
        });
      } else {
        toast({
          title: "Failed to create profile",
          description: error.message,
          variant: "destructive"
        });
      }
    }
  });

  const handleLandingComplete = (userData: {
    username: string;
    ageRange?: string;
    gender?: string;
    lookingFor?: string;
    interests: string[];
    ageAttested: boolean;
    inviteCode?: string;
    joinLatitude?: number;
    joinLongitude?: number;
  }) => {
    setLandingData(userData);
  };

  const handleOnboardingComplete = async (additionalData: {
    latitude?: number | null;
    longitude?: number | null;
    country?: string | null;
    city?: string | null;
    inviteCode?: string;
    joinLatitude?: number;
    joinLongitude?: number;
  }) => {
    if (!landingData) return;

    console.log('[FRONTEND] Home - Creating user with interests:', landingData.interests);

    // Create anonymous user
    createAnonymousUserMutation.mutate({
      username: landingData.username,
      ageRange: landingData.ageRange,
      gender: landingData.gender,
      bio: landingData.lookingFor,
      interests: landingData.interests,
      latitude: additionalData.latitude,
      longitude: additionalData.longitude,
      country: additionalData.country,
      city: additionalData.city,
      inviteCode: additionalData.inviteCode,
      joinLatitude: additionalData.joinLatitude,
      joinLongitude: additionalData.joinLongitude,
      ageAttested: landingData.ageAttested,
    });
  };

  // Show branded loading while the anonymous profile is created
  if (createAnonymousUserMutation.isPending) {
    return <BrandedLoader label="Brewing your profile…" sub="setting your table · about 1s" />;
  }

  // Do not show signup or the invite gate while an existing cookie session is
  // still being restored (notably after password or magic-link sign-in).
  if (!authReady && !user) {
    return <BrandedLoader label="Checking your table…" />;
  }

  // Show onboarding flow after landing page data is captured
  if (landingData) {
    return (
      <Suspense fallback={<BrandedLoader />}>
        <OnboardingFlow 
          initialData={landingData} 
          onComplete={handleOnboardingComplete}
          onCancel={() => setLandingData(null)}
        />
      </Suspense>
    );
  }

  // Show main app if user exists (anonymous session)
  if (user) {
    return (
      <Suspense fallback={<BrandedLoader />}>
        <MainApp />
      </Suspense>
    );
  }

  // Show landing page for new users
  return (
    <>
      <Suspense fallback={<BrandedLoader />}>
        <LandingPage
          onStartBrewing={handleLandingComplete}
          initialJoinPass={joinPass}
          onJoinPass={setJoinPass}
        />
      </Suspense>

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
              // Stay on location settings page, just close the dialog
            }}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              setShowDuplicateUsernameDialog(false);
              setLandingData(null); // Go back to landing page to change username
            }}>
              Okay
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
