import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LocationSelectionModal } from './LocationSelectionModal';
import { InviteStep } from './InviteStep';
import { TablesFullNotice } from './TablesFullNotice';
import type { PublicJoinPolicy } from '@shared/schema';
import { fetchJoinPolicy, hasJoinPass, type JoinPass } from '@/lib/joinPolicy';
import ReactMarkdown from 'react-markdown';
import { Loader2, ArrowRight } from 'lucide-react';
import { trackOnboardingStep, trackOnboardingCompleted } from '@/lib/analytics';

// Editorial location glyphs (design assets: client/public/assets/icons/*.svg),
// inlined so their currentColor strokes follow the surrounding text colour.
function LocalRings({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 34 34" fill="none" className={className} aria-hidden="true">
      <circle cx="17" cy="17" r="15" stroke="currentColor" strokeWidth="1" strokeDasharray="2 3" opacity=".4" />
      <circle cx="17" cy="17" r="10" stroke="currentColor" strokeWidth="1" opacity=".7" />
      <circle cx="17" cy="17" r="3" fill="currentColor" />
    </svg>
  );
}
function CityGlobe({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="1.2" className={className} aria-hidden="true">
      <circle cx="17" cy="17" r="13" />
      <path d="M4 17h26M17 4a18 18 0 0 1 0 26M17 4a18 18 0 0 0 0 26" />
      <circle cx="17" cy="17" r="2.5" fill="currentColor" stroke="none" />
    </svg>
  );
}
function Constellation({ className = '' }: { className?: string }) {
  const dots = [
    [6, 8, 1.8, 0.4], [14, 5, 1.2, 0.55], [22, 9, 1.2, 0.7], [28, 15, 1.8, 0.85],
    [24, 22, 1.2, 0.4], [16, 26, 1.2, 0.55], [8, 22, 1.8, 0.7], [5, 16, 1.2, 0.85],
    [15, 15, 1.2, 0.4], [20, 17, 1.8, 0.55],
  ];
  return (
    <svg viewBox="0 0 34 34" fill="none" className={className} aria-hidden="true">
      {dots.map(([cx, cy, r, o], i) => (
        <circle key={i} cx={cx} cy={cy} r={r} fill="currentColor" opacity={o} />
      ))}
    </svg>
  );
}

interface OnboardingFlowProps {
  initialData: {
    username: string;
    ageRange?: string;
    gender?: string;
    lookingFor?: string;
    interests: string[];
    inviteCode?: string;
    joinLatitude?: number;
    joinLongitude?: number;
  };
  onComplete: (additionalData: {
    latitude?: number | null;
    longitude?: number | null;
    country?: string | null;
    city?: string | null;
    inviteCode?: string;
    joinLatitude?: number;
    joinLongitude?: number;
  }) => void;
  onCancel?: () => void;
}

export function OnboardingFlow({ initialData, onComplete, onCancel }: OnboardingFlowProps) {
  const [step, setStep] = useState<'invite' | 'terms' | 'location'>('terms');
  // What lets this newcomer create an account: a validated code and/or a position
  // inside the venue radius. Normally earned on the landing page and passed in.
  const [joinPass, setJoinPass] = useState<JoinPass>({
    inviteCode: initialData.inviteCode,
    joinLatitude: initialData.joinLatitude,
    joinLongitude: initialData.joinLongitude,
  });
  const [policy, setPolicy] = useState<PublicJoinPolicy | null>(null);
  const [locationChoice, setLocationChoice] = useState<{ latitude?: number; longitude?: number } | null>(null);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [isRequestingLocation, setIsRequestingLocation] = useState(false);
  const [tosContent, setTosContent] = useState<string>('');
  const [isLoadingTos, setIsLoadingTos] = useState(true);

  useEffect(() => {
    // The landing page is the gate; if it already produced a pass, start at terms.
    if (hasJoinPass(joinPass)) return;
    // Otherwise show the join step unless the rule is "open". fetchJoinPolicy fails
    // CLOSED (to "code"), so a failed config fetch can never open sign-up.
    fetchJoinPolicy().then((p) => {
      if (p.rule !== 'open') {
        setPolicy(p);
        setStep('invite');
      }
    });
  }, []);

  useEffect(() => {
    fetch('/TOS.md')
      .then(response => response.text())
      .then(text => {
        setTosContent(text);
        setIsLoadingTos(false);
      })
      .catch(error => {
        console.error('Error loading TOS:', error);
        setTosContent('Failed to load Terms of Service. Please try again later.');
        setIsLoadingTos(false);
      });
  }, []);

  const handleContinue = () => {
    if (step === 'terms') {
      // Track terms acceptance
      trackOnboardingStep({
        step: 'terms',
        completed: true,
      });
      setStep('location');
    }
  };

  const handleLocationChoice = (location?: { latitude: number; longitude: number }) => {
    setLocationChoice(location || null);
  };

  const requestBrowserLocation = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser');
      return;
    }

    setIsRequestingLocation(true);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        setIsRequestingLocation(false);

        // Track onboarding completion with location
        trackOnboardingStep({
          step: 'location',
          completed: true,
        });
        trackOnboardingCompleted();

        // Pass coordinates directly to onComplete to avoid async state issues
        onComplete({
          latitude,
          longitude,
          country: null,
          city: null,
          ...joinPass,
        });
      },
      (error) => {
        setIsRequestingLocation(false);
        let errorMessage = 'Unable to get your location. ';
        
        switch (error.code) {
          case error.PERMISSION_DENIED:
            errorMessage += 'Please allow location access in your browser settings.';
            break;
          case error.POSITION_UNAVAILABLE:
            errorMessage += 'Location information is unavailable.';
            break;
          case error.TIMEOUT:
            errorMessage += 'Location request timed out.';
            break;
          default:
            errorMessage += 'An unknown error occurred.';
        }
        
        alert(errorMessage);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0
      }
    );
  };

  if (step === 'invite' && policy) {
    return <InviteStep policy={policy} onPass={(pass) => { setJoinPass(pass); setStep('terms'); }} />;
  }

  if (step === 'terms') {
    if (isLoadingTos) {
      return (
        <div className="min-h-screen coffee-gradient flex items-center justify-center">
          <div className="text-center space-y-4">
            <Loader2 className="w-12 h-12 animate-spin mx-auto text-primary" />
            <p className="text-lg font-medium text-foreground">Loading Terms of Service...</p>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-background text-foreground">
        <div className="mx-auto flex h-screen w-full max-w-md flex-col px-5 pb-8">
          <header className="flex items-center justify-between pt-5">
            <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">step 01 / 02</div>
            <ThemeToggle />
          </header>

          <div className="mt-5">
            <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— before you sit down ——</div>
            <h1 className="mt-2 font-display text-4xl leading-none">The house rules.</h1>
            <p className="mt-2.5 text-[15px] text-muted-foreground">
              Short version: be a decent guest. Long version below.
            </p>
          </div>

          <TablesFullNotice className="mt-4" />

          {/* min-h-0 lets this flex child shrink below its content so the box
              (not the whole page) scrolls; h-screen on the column bounds it. */}
          <div className="prose prose-sm dark:prose-invert mt-4 max-w-none min-h-0 flex-1 overflow-y-auto rounded-xl border border-border bg-card p-5 text-sm">
            {/* Offset the TOS markdown headings by one level so they nest under the
                page <h1> ("The house rules.") — keeps a valid heading hierarchy. */}
            <ReactMarkdown
              components={{
                h1: ({ node, ...props }) => <h2 {...props} />,
                h2: ({ node, ...props }) => <h3 {...props} />,
                h3: ({ node, ...props }) => <h4 {...props} />,
                h4: ({ node, ...props }) => <h5 {...props} />,
                h5: ({ node, ...props }) => <h6 {...props} />,
                h6: ({ node, ...props }) => <h6 {...props} />,
              }}
            >{tosContent}</ReactMarkdown>
          </div>

          <p className="mt-3 text-center text-xs text-muted-foreground">
            By tapping "I agree" you confirm you are 18+ and accept our{' '}
            <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-primary underline">Terms</a>,{' '}
            <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-primary underline">Privacy Policy</a>, and{' '}
            <a href="/child-safety" target="_blank" rel="noopener noreferrer" className="text-primary underline">Child Safety Policy</a>.
          </p>

          <div className="mt-5 flex gap-3">
            <Button
              onClick={onCancel}
              variant="outline"
              className="flex-1 rounded-md py-4 text-base"
            >
              Cancel
            </Button>
            <Button
              onClick={handleContinue}
              className="flex-1 gap-2 rounded-md bg-primary py-4 text-base text-primary-foreground hover:bg-crema-deep"
            >
              I agree <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (step === 'location') {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-5 pb-8">
          <header className="flex items-center justify-between pt-5">
            <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">step 02 / 02</div>
            <ThemeToggle />
          </header>

          <div className="mt-5">
            <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— set your range ——</div>
            <h1 className="mt-2 font-display text-[42px] leading-[0.95]">How close do you want strangers?</h1>
            <p className="mt-2.5 text-[15px] text-muted-foreground">
              You can change this anytime in <span className="font-mono text-[13px]">Profile · Privacy</span>.
            </p>
          </div>

          <TablesFullNotice className="mt-4" />

          <div className="mt-5 space-y-3">
            {/* Allow location */}
            <button
              className={`flex w-full items-start gap-3.5 rounded-xl border bg-card p-4 text-left transition-colors ${
                isRequestingLocation ? 'cursor-wait opacity-60' : 'cursor-pointer hover:border-primary'
              }`}
              onClick={() => { if (!isRequestingLocation) requestBrowserLocation(); }}
              data-testid="button-allow-location"
            >
              <div className="grid h-16 w-16 flex-none place-items-center rounded-xl border border-border text-primary">
                {isRequestingLocation
                  ? <Loader2 className="h-6 w-6 animate-spin" />
                  : <LocalRings className="h-7 w-7" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">opt · a</span>
                  <span className="ml-auto rounded-stamp border border-border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground">50 km radius</span>
                </div>
                <div className="font-display text-2xl leading-tight text-foreground">
                  {isRequestingLocation ? 'Requesting…' : 'Allow location'}
                </div>
                <div className="mt-1.5 text-[13.5px] leading-snug text-muted-foreground">
                  Match with people inside a 50 km circle around you.
                </div>
              </div>
            </button>

            {/* Pick a city */}
            <button
              className="flex w-full items-start gap-3.5 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary"
              onClick={() => setShowLocationModal(true)}
              data-testid="button-customize-location"
            >
              <div className="grid h-16 w-16 flex-none place-items-center rounded-xl border border-border text-primary">
                <CityGlobe className="h-7 w-7" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">opt · b</span>
                  <span className="ml-auto rounded-stamp border border-border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground">you choose</span>
                </div>
                <div className="font-display text-2xl leading-tight text-foreground">Pick a city</div>
                <div className="mt-1.5 text-[13.5px] leading-snug text-muted-foreground">
                  Choose any country and city — visit somewhere new.
                </div>
              </div>
            </button>

            {/* Anywhere on earth */}
            <button
              className="flex w-full items-start gap-3.5 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary"
              onClick={() => {
                trackOnboardingStep({ step: 'location', completed: true });
                trackOnboardingCompleted();
                onComplete({ latitude: null, longitude: null, country: null, city: null, ...joinPass });
              }}
              data-testid="button-without-location"
            >
              <div className="grid h-16 w-16 flex-none place-items-center rounded-xl border border-border text-primary">
                <Constellation className="h-7 w-7" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">opt · c</span>
                  <span className="ml-auto rounded-stamp border border-border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground">global</span>
                </div>
                <div className="font-display text-2xl leading-tight text-foreground">Anywhere on earth</div>
                <div className="mt-1.5 text-[13.5px] leading-snug text-muted-foreground">
                  Skip location entirely. Talk to strangers worldwide.
                </div>
              </div>
            </button>
          </div>

          <p className="mt-5 text-center font-mono text-[10.5px] tracking-[0.12em] text-muted-foreground">
            location stays on your device · hashed before it leaves
          </p>

          <div className="mt-3">
            <Button onClick={onCancel} variant="outline" className="w-full rounded-md py-3">
              Cancel
            </Button>
          </div>
        </div>

        {/* Location Selection Modal */}
        <LocationSelectionModal
          isOpen={showLocationModal}
          onClose={() => setShowLocationModal(false)}
          onSelect={(country, city) => {
            setShowLocationModal(false);

            // Track onboarding completion with custom location
            trackOnboardingStep({
              step: 'location',
              completed: true,
            });
            trackOnboardingCompleted();

            // Complete onboarding with selected country and city
            onComplete({
              latitude: null,
              longitude: null,
              country,
              city,
              ...joinPass,
            });
          }}
        />
      </div>
    );
  }

  return null;
}
