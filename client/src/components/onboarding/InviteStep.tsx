import { useState } from 'react';
import { InviteCard } from './InviteCard';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LoginModal } from '@/components/auth/LoginModal';
import { PasswordResetModal } from '@/components/auth/PasswordResetModal';

export function InviteStep({ onValid }: { onValid: (code: string) => void }) {
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showPasswordResetModal, setShowPasswordResetModal] = useState(false);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex h-screen w-full max-w-md flex-col px-5 pb-8">
        <header className="flex items-center justify-between pt-5">
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">invite only</div>
          <ThemeToggle />
        </header>
        <div className="flex flex-1 flex-col justify-center gap-4">
          <h1 className="font-display text-2xl font-medium">You're invited</h1>
          <p className="text-sm text-muted-foreground">
            CoffeeShop is invite-only during the beta. Enter the code you were given to continue.
          </p>
          <InviteCard onValid={onValid} onSignIn={() => setShowLoginModal(true)} />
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
