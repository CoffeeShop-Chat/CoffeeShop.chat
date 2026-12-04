import { useState } from 'react';
import type { PublicJoinPolicy } from '@shared/schema';
import { joinIntro, usesLocation, type JoinPass } from '@/lib/joinPolicy';
import { JoinGate } from './JoinGate';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LoginModal } from '@/components/auth/LoginModal';
import { PasswordResetModal } from '@/components/auth/PasswordResetModal';

export function InviteStep({ policy, onPass }: { policy: PublicJoinPolicy; onPass: (pass: JoinPass) => void }) {
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showPasswordResetModal, setShowPasswordResetModal] = useState(false);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex h-screen w-full max-w-md flex-col px-5 pb-8">
        <header className="flex items-center justify-between pt-5">
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            {usesLocation(policy.rule) ? 'join' : 'invite only'}
          </div>
          <ThemeToggle />
        </header>
        <div className="flex flex-1 flex-col justify-center gap-4">
          <h1 className="font-display text-2xl font-medium">
            {usesLocation(policy.rule) ? `Join ${policy.venueName}` : "You're invited"}
          </h1>
          <p className="text-sm text-muted-foreground">{joinIntro(policy)}</p>
          <JoinGate policy={policy} onPass={onPass} onSignIn={() => setShowLoginModal(true)} />
        </div>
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
