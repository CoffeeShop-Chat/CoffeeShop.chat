import { useEffect, useRef, useState, Suspense } from 'react';
import { lazyWithReload } from '@/lib/lazyWithReload';
import { useMutation } from '@tanstack/react-query';
import { isJoinRefused, type JoinPass } from '@/lib/joinPolicy';
import { choiceLabel, refusalKind, type RefusalKind } from '@/lib/signupHold';
import { useUser } from '@/contexts/UserContext';
import { apiRequest } from '@/lib/queryClient';
import { getHumanCheckToken, HumanCheckError } from '@/lib/humanCheck';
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
const SignupHold = lazyWithReload(() => import('@/components/onboarding/SignupHold').then(m => ({ default: m.SignupHold })));
const MainApp = lazyWithReload(() => import('@/components/main/MainApp').then(m => ({ default: m.MainApp })));

/** Everything POST /api/users/anonymous is sent. Held in memory only. */
interface AnonymousSignup {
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
}

/**
 * The last sign-up was refused because every place is taken or the visitor's
 * network address is at its hourly limit. Their answers stay here, in React
 * state only, so a retry needs nothing typed again.
 */
interface SignupHoldState {
  kind: RefusalKind;
  payload: AnonymousSignup;
  /** Attempts refused so far. */
  tries: number;
  secondsLeft: number;
  totalSeconds: number;
  /**
   * A retry has been sent and not answered yet. Kept here, beside the
   * countdown, and not read from the mutation: the mutation reports
   * "finished" a moment before its answer reaches this state, and in that gap
   * a finished countdown would look like a reason to send again.
   */
  sending: boolean;
}

const DEFAULT_RETRY_SECONDS = 60;

export default function Home() {
  const { user, setUser, authReady } = useUser();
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
  const [hold, setHold] = useState<SignupHoldState | null>(null);
  const [tabVisible, setTabVisible] = useState(() => document.visibilityState === 'visible');
  // One sign-up request at a time, whoever asks: the first attempt, the
  // countdown, or a press on "Try now".
  const signupInFlight = useRef(false);
  // "Start over" was pressed while a retry was on its way: a refusal that
  // arrives afterwards must not bring the hold screen back.
  const startedOver = useRef(false);

  const createAnonymousUserMutation = useMutation({
    mutationFn: async (userData: AnonymousSignup) => {
      // A fresh token for every attempt: each works once, for five minutes.
      const turnstileToken = await getHumanCheckToken();
      // "Start over" was pressed while the check was running: send nothing.
      if (startedOver.current) throw new HumanCheckError('cancelled');
      const response = await apiRequest('POST', '/api/users/anonymous', { ...userData, turnstileToken });
      return response.json();
    },
    onSuccess: (data) => {
      signupInFlight.current = false;
      startedOver.current = false;
      setUser(data.user);
      setLandingData(null);
      setJoinPass(null);
      setHold(null);
    },
    onError: (error: any, variables) => {
      signupInFlight.current = false;
      if (startedOver.current) {
        startedOver.current = false;
        return;
      }
      // Full, or the network address at its limit: neither is the visitor's
      // fault and both pass. Keep their answers and show the hold screen.
      const kind = refusalKind(error);
      if (kind) {
        const wait = kind === 'full' ? (error.retryAfterSeconds ?? DEFAULT_RETRY_SECONDS) : 0;
        setHold((previous) => ({
          kind,
          payload: variables,
          tries: (previous?.tries ?? 0) + 1,
          secondsLeft: wait,
          totalSeconds: wait,
          sending: false,
        }));
        return;
      }
      setHold(null);

      // The check did not finish. Their answers are kept; they can press again.
      if (error instanceof HumanCheckError) {
        if (error.reason !== 'cancelled') {
          toast({ title: "Couldn't check you're a person", description: error.message, variant: "destructive" });
        }
        return;
      }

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

    if (signupInFlight.current) return;
    signupInFlight.current = true;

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

  const sendSignup = createAnonymousUserMutation.mutate;
  const waitingForSeat = hold?.kind === 'full' && !hold.sending;

  /** Send the held request again, unless one is already on its way. */
  const retryHeld = () => {
    if (!hold || signupInFlight.current) return;
    signupInFlight.current = true;
    setHold((current) => (current ? { ...current, sending: true } : current));
    sendSignup(hold.payload);
  };

  useEffect(() => {
    const onChange = () => setTabVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  // Count down to the next automatic try. Paused while the tab is hidden, so
  // a forgotten background tab does not keep asking the server.
  useEffect(() => {
    if (!waitingForSeat || !tabVisible) return;
    const timer = window.setInterval(() => {
      setHold((current) =>
        current && current.kind === 'full' && current.secondsLeft > 0
          ? { ...current, secondsLeft: current.secondsLeft - 1 }
          : current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [waitingForSeat, tabVisible]);

  const countdownOver = waitingForSeat && hold?.secondsLeft === 0;
  useEffect(() => {
    if (countdownOver && tabVisible) retryHeld();
    // Deliberately keyed on the moment the countdown ends (or the tab returns
    // at zero), not on every change to the held payload.
  }, [countdownOver, tabVisible]);

  if (hold) {
    return (
      <Suspense fallback={<BrandedLoader />}>
        <SignupHold
          kind={hold.kind}
          tries={hold.tries}
          secondsLeft={hold.secondsLeft}
          totalSeconds={hold.totalSeconds}
          trying={hold.sending}
          choice={choiceLabel(hold.payload)}
          onRetry={retryHeld}
          onStartOver={() => {
            startedOver.current = signupInFlight.current;
            setHold(null);
            setLandingData(null);
          }}
        />
      </Suspense>
    );
  }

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
