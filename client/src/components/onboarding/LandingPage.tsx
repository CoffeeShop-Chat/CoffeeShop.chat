import { useRef, useState } from 'react';
import { Code, Trophy, Brain, Gamepad2, Music, Palette, BookOpen, Plane, UtensilsCrossed, Dumbbell, Landmark, Film, Camera, Tv, Atom, LogIn, RefreshCw, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { StampAvatar } from '@/components/ui/StampAvatar';
import { CoffeeMark } from '@/components/ui/CoffeeMark';
import { generateUsername } from '@/lib/usernameGenerator';
import { AGE_RANGES, GENDERS } from '@shared/constants';
import { LoginModal } from '@/components/auth/LoginModal';
import { TablesFullNotice } from '@/components/onboarding/TablesFullNotice';
import { PasswordResetModal } from '@/components/auth/PasswordResetModal';
import { hasJoinPass, joinIntro, JOIN_UNAVAILABLE_MESSAGE, type JoinPass } from '@/lib/joinPolicy';
import { useJoinPolicy } from '@/hooks/useJoinPolicy';
import { JoinGate } from './JoinGate';

const INTERESTS = [
  { id: 'Technology', label: 'Technology', icon: Code },
  { id: 'Sports', label: 'Sports', icon: Trophy },
  { id: 'Philosophy', label: 'Philosophy', icon: Brain },
  { id: 'Gaming', label: 'Gaming', icon: Gamepad2 },
  { id: 'Music', label: 'Music', icon: Music },
  { id: 'Art', label: 'Art', icon: Palette },
  { id: 'Literature', label: 'Literature', icon: BookOpen },
  { id: 'Science', label: 'Science', icon: Atom },
  { id: 'Travel', label: 'Travel', icon: Plane },
  { id: 'Food', label: 'Food', icon: UtensilsCrossed },
  { id: 'Fitness', label: 'Fitness', icon: Dumbbell },
  { id: 'Politics', label: 'Politics', icon: Landmark },
  { id: 'Movies', label: 'Movies', icon: Film },
  { id: 'Photography', label: 'Photography', icon: Camera },
  { id: 'Anime', label: 'Anime', icon: Tv },
];

interface LandingPageProps {
  onStartBrewing: (userData: {
    username: string;
    ageRange?: string;
    gender?: string;
    lookingFor?: string;
    interests: string[];
    ageAttested: boolean;
    inviteCode?: string;
    joinLatitude?: number;
    joinLongitude?: number;
  }) => void;
  // Preserves a pass the newcomer already earned (a validated code, or a
  // position inside the venue radius) across a cancel/409-retry round trip in
  // the parent (Home), which unmounts LandingPage and would otherwise wipe it.
  initialJoinPass?: JoinPass | null;
  onJoinPass?: (pass: JoinPass) => void;
}

// Mono section marker: "01 · your handle" with a trailing rule.
function SectionHead({ label, trailing }: { label: string; trailing?: React.ReactNode }) {
  return (
    <div className="mt-6 mb-2.5 flex items-center gap-2.5">
      <span className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">{label}</span>
      <span className="h-px flex-1 bg-border" />
      {trailing}
    </div>
  );
}

export function LandingPage({ onStartBrewing, initialJoinPass, onJoinPass }: LandingPageProps) {
  const [username, setUsername] = useState(generateUsername());
  const [isEditingUsername, setIsEditingUsername] = useState(false);
  const [ageRange, setAgeRange] = useState<string>('');
  const [gender, setGender] = useState<string>('');
  const [lookingFor, setLookingFor] = useState('');
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showPasswordResetModal, setShowPasswordResetModal] = useState(false);
  const [ageAttested, setAgeAttested] = useState(false);
  // The server's joining rule. "unavailable" = it could not be read: the page
  // says so and offers another try. It never guesses a rule: a guessed "code"
  // showed an invitation form on an open server. The server decides at sign-up.
  const { state: join, retry: retryJoinPolicy } = useJoinPolicy();
  const [joinPass, setJoinPass] = useState<JoinPass | null>(initialJoinPass ?? null);
  // Someone who already earned a pass is not stopped by a rule that cannot be
  // read (they were not before either): the server decides at sign-up.
  const hasPass = hasJoinPass(joinPass);
  const joinStatusRef = useRef<HTMLDivElement>(null);

  const charCount = lookingFor.length;

  const toggleInterest = (interestId: string) => {
    if (selectedInterests.includes(interestId)) {
      setSelectedInterests(selectedInterests.filter(id => id !== interestId));
    } else if (selectedInterests.length < 5) {
      setSelectedInterests([...selectedInterests, interestId]);
    }
  };

  const handleStartBrewing = () => {
    if (selectedInterests.length < 2 || !ageAttested) return;

    onStartBrewing({
      username,
      ageRange: ageRange || undefined,
      gender: gender || undefined,
      lookingFor: lookingFor.trim() || undefined,
      interests: selectedInterests,
      ageAttested,
      ...(joinPass ?? {}),
    });
  };

  // Underline-style trigger to match the editorial "cs-field" form rows.
  const fieldTrigger =
    "h-auto rounded-none border-0 border-b border-input bg-transparent px-0.5 pb-2 pt-2.5 text-base shadow-none focus:ring-0 focus:border-primary data-[state=open]:border-primary";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-5 pb-10">
        {/* Top bar */}
        <header className="flex items-center justify-between pt-5">
          <ThemeToggle />
          <div className="font-mono text-[10px] uppercase tracking-cap text-muted-foreground">
            № 037 · est. 2026
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowLoginModal(true)}
            className="gap-1.5 rounded-stamp border-border font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:border-muted-foreground hover:text-foreground"
            data-testid="button-login"
          >
            Sign in <LogIn className="h-3 w-3" />
          </Button>
        </header>

        {/* Brand block */}
        <div className="mt-6 text-center">
          <div className="mb-2.5 flex justify-center">
            <CoffeeMark size={76} animated />
          </div>
          <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
            —— anonymous café ——
          </div>
          {join.status === 'ready' && join.policy.rule === 'code' && (
            <div className="mt-1 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
              invite only
            </div>
          )}
          {/* The name: Young Serif (font-wordmark). It runs about 10% wider than
              the headline font, so the sizes are 10% smaller than they were. */}
          <h1 className="mt-3.5 font-wordmark leading-[0.95] tracking-[-0.01em]" data-testid="wordmark">
            <span className="text-[clamp(2.5rem,13.5vw,3.6rem)]">coffeeshop</span>
            <span className="text-[clamp(2rem,10.8vw,2.9rem)] text-primary">.</span>
          </h1>
          <p className="mx-auto mt-3.5 max-w-[340px] text-pretty text-[15px] leading-relaxed text-muted-foreground">
            Pull up a chair. Strangers, short notes, slow talk —
            <span className="font-display text-foreground"> over a warm cup.</span>
          </p>
        </div>

        {join.status === 'loading' || (join.status === 'unavailable' && !hasPass) ? (
          // One block for "loading" and "couldn't load". A screen reader
          // announces a status element when its text changes, not when a filled
          // one appears; and the keyboard focus needs somewhere to stay when
          // "Try again" is pressed and the button goes away.
          <div
            ref={joinStatusRef}
            tabIndex={-1}
            className="mt-10 flex flex-col items-center text-center focus:outline-none"
            data-testid="join-status"
          >
            <div role="status" aria-live="polite">
              {join.status === 'loading' ? (
                <>
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
                  <span className="sr-only">Loading the sign-up page</span>
                </>
              ) : (
                <p className="text-sm text-muted-foreground" data-testid="join-unavailable">{JOIN_UNAVAILABLE_MESSAGE}</p>
              )}
            </div>
            {join.status === 'unavailable' && (
              <Button
                variant="outline"
                className="mt-4"
                onClick={() => {
                  joinStatusRef.current?.focus();
                  retryJoinPolicy();
                }}
                data-testid="button-join-retry"
              >
                Try again
              </Button>
            )}
          </div>
        ) : join.status === 'ready' && join.policy.rule !== 'open' && !hasPass ? (
          <div className="mt-8">
            <p className="text-sm text-muted-foreground">{joinIntro(join.policy)}</p>
            <div className="mt-4">
              <JoinGate
                policy={join.policy}
                onPass={(pass) => {
                  setJoinPass(pass);
                  onJoinPass?.(pass);
                }}
                onSignIn={() => setShowLoginModal(true)}
              />
            </div>
          </div>
        ) : (
          <>
        {/* 01 · your handle */}
        <SectionHead label="01 · your handle" />
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5">
          <StampAvatar seed={username} size="base" />
          <div className="min-w-0 flex-1">
            {isEditingUsername ? (
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value.substring(0, 15))}
                onBlur={() => {
                  setIsEditingUsername(false);
                  if (!username.trim()) setUsername(generateUsername());
                }}
                autoFocus
                aria-label="Username"
                className="h-8 border-0 border-b border-input bg-transparent px-0 font-display text-xl shadow-none focus-visible:ring-0"
                data-testid="input-username"
              />
            ) : (
              <button
                type="button"
                onClick={() => setIsEditingUsername(true)}
                className="block max-w-full truncate text-left font-display text-xl leading-none text-foreground"
                data-testid="text-username"
              >
                {username}
              </button>
            )}
            <div className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
              auto-generated · tap to customise
            </div>
          </div>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setUsername(generateUsername())}
            className="h-9 w-9 flex-none rounded-stamp border-border text-muted-foreground hover:border-muted-foreground hover:text-foreground"
            aria-label="Generate a new username"
            data-testid="button-customize-username"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* 02 · about you · optional */}
        <SectionHead label="02 · about you · optional" />
        <div className="space-y-1">
          <div className="flex items-baseline gap-3 border-b border-input py-1">
            <span className="flex-none basis-20 font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">
              Age
            </span>
            <Select value={ageRange} onValueChange={setAgeRange}>
              <SelectTrigger aria-label="Age range" className={`flex-1 ${fieldTrigger}`} data-testid="select-age-range">
                <SelectValue placeholder="Select range" />
              </SelectTrigger>
              <SelectContent>
                {AGE_RANGES.map(range => (
                  <SelectItem key={range} value={range}>{range}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-baseline gap-3 border-b border-input py-1">
            <span className="flex-none basis-20 font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">
              Gender
            </span>
            <Select value={gender} onValueChange={setGender}>
              <SelectTrigger aria-label="Gender" className={`flex-1 ${fieldTrigger}`} data-testid="select-gender">
                <SelectValue placeholder="Select" />
              </SelectTrigger>
              <SelectContent>
                {GENDERS.map(g => (
                  <SelectItem key={g} value={g}>{g}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* 03 · looking for */}
        <SectionHead label="03 · looking for" />
        <div className="relative">
          <Textarea
            value={lookingFor}
            onChange={(e) => setLookingFor(e.target.value)}
            placeholder="e.g. someone to argue about italian films at 11pm"
            aria-label="What you're looking for"
            maxLength={50}
            rows={2}
            className="resize-none rounded-md border-border bg-card pr-14"
            data-testid="textarea-looking-for"
          />
          <span className={`absolute bottom-2 right-3 font-mono text-[11px] ${charCount > 50 ? 'text-destructive' : 'text-muted-foreground'}`}>
            {charCount}/50
          </span>
        </div>

        {/* 04 · interests · pick 2–5 */}
        <SectionHead
          label="04 · interests · pick 2–5"
          trailing={
            <span
              className={`font-mono text-[11px] ${selectedInterests.length >= 2 ? 'text-success' : 'text-muted-foreground'}`}
              data-testid="text-interest-count"
            >
              {selectedInterests.length}/5
            </span>
          }
        />
        <div className="flex flex-wrap gap-2">
          {INTERESTS.map((interest, i) => {
            const isSelected = selectedInterests.includes(interest.id);
            const isDisabled = !isSelected && selectedInterests.length >= 5;
            return (
              <button
                key={interest.id}
                type="button"
                onClick={() => toggleInterest(interest.id)}
                disabled={isDisabled}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-[7px] text-[13px] transition-colors ${
                  isSelected
                    ? 'border-transparent bg-secondary text-secondary-foreground'
                    : 'border-border text-foreground hover:border-muted-foreground'
                } ${isDisabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}
                data-testid={`button-interest-${interest.id}`}
              >
                <span className={`font-mono text-[10px] ${isSelected ? 'text-secondary-foreground/65' : 'text-muted-foreground'}`}>
                  {String(i + 1).padStart(2, '0')}
                </span>
                {interest.label}
                {isSelected && <Check className="h-3 w-3" />}
              </button>
            );
          })}
        </div>

        {/* CTA */}
        <div className="mt-6">
          <TablesFullNotice className="mb-3" />
          {/* 18+ attestation (required) */}
          <div className="mb-3 flex items-start gap-2 text-left">
            <Checkbox
              id="age-attest"
              checked={ageAttested}
              onCheckedChange={(checked) => setAgeAttested(checked === true)}
              data-testid="checkbox-age-attest"
              className="mt-1"
            />
            <label htmlFor="age-attest" className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground">
              I confirm I am 18 years of age or older.
            </label>
          </div>
          <Button
            onClick={handleStartBrewing}
            disabled={selectedInterests.length < 2 || !ageAttested}
            className="flex h-auto w-full items-center justify-center gap-2 rounded-md bg-primary py-4 text-primary-foreground hover:bg-crema-deep"
            data-testid="button-start-brewing"
          >
            <span className="font-display text-xl">Start brewing</span>
            <span className="ml-auto font-mono text-[11px] tracking-[0.1em] opacity-85">№ 037 →</span>
          </Button>
          <p className="mt-3.5 text-center font-mono text-[11px] tracking-[0.1em] text-muted-foreground">
            no email · no phone · anonymous by default
          </p>
        </div>
          </>
        )}
      </div>

      {/* Login Modal */}
      <LoginModal
        open={showLoginModal}
        onOpenChange={setShowLoginModal}
        onForgotPassword={() => {
          setShowLoginModal(false);
          setShowPasswordResetModal(true);
        }}
      />

      {/* Password Reset Modal */}
      <PasswordResetModal
        open={showPasswordResetModal}
        onOpenChange={setShowPasswordResetModal}
      />
    </div>
  );
}
