import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Mail, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

interface PasswordResetModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PasswordResetModal({ open, onOpenChange }: PasswordResetModalProps) {
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'input' | 'email-sent'>('input');

  const resetPasswordMutation = useMutation({
    mutationFn: async (data: { email: string }) => {
      const response = await apiRequest('POST', '/api/auth/password-reset', data);
      return response.json();
    },
    onSuccess: () => {
      setStep('email-sent');
    },
    onError: (error: any) => {
      toast({
        title: "Failed to send reset email",
        description: error.message || "Please try again",
        variant: "destructive",
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!email) {
      toast({
        title: "Email required",
        description: "Please enter your email address",
        variant: "destructive",
      });
      return;
    }

    resetPasswordMutation.mutate({ email });
  };

  const handleClose = () => {
    setStep('input');
    setEmail('');
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="bg-background sm:max-w-[440px]">
        {step === 'input' ? (
          <>
            <DialogHeader className="space-y-2 text-left">
              <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
                —— forgot your seat ——
              </div>
              <DialogTitle className="font-display text-[28px] font-medium leading-tight text-foreground">
                We'll send you a reset link.
              </DialogTitle>
              <DialogDescription className="text-[15px] leading-[1.45] text-muted-foreground">
                Drop your email below — we'll mail a one-time link that lets you set a new password.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="mt-4 space-y-5">
              <div className="space-y-1.5">
                <Label
                  htmlFor="reset-email"
                  className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground"
                >
                  Email
                </Label>
                <Input
                  id="reset-email"
                  type="email"
                  placeholder="you@somewhere.cafe"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="rounded-none border-0 border-b border-border bg-transparent px-0 text-foreground focus-visible:border-primary focus-visible:ring-0 focus-visible:ring-offset-0"
                />
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={resetPasswordMutation.isPending}
              >
                {resetPasswordMutation.isPending ? (
                  <>Sending...</>
                ) : (
                  <>
                    Send reset link
                    <Mail className="ml-2 h-4 w-4" />
                  </>
                )}
              </Button>

              <div className="text-center font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                remember your password?{' '}
                <button
                  type="button"
                  onClick={handleClose}
                  className="text-primary underline-offset-2 hover:underline"
                >
                  sign in
                </button>
              </div>
            </form>
          </>
        ) : (
          <>
            <DialogHeader className="flex flex-col items-center text-center">
              <div className="mb-3 grid h-24 w-24 place-items-center rounded-3xl border border-primary bg-primary/10 text-primary">
                <CheckCircle2 className="h-9 w-9" />
              </div>
              <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
                —— reset link sent ——
              </div>
              <DialogTitle className="font-display text-[28px] font-medium leading-tight text-foreground">
                Check your inbox.
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-5 py-2">
              <p className="text-center text-[15px] leading-[1.45] text-muted-foreground">
                If an account exists for{' '}
                <strong className="font-medium text-foreground">{email}</strong>, you'll
                receive a password reset link shortly.
              </p>

              <div className="space-y-2 text-[15px] leading-[1.45] text-muted-foreground">
                <p className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
                  next steps
                </p>
                <ol className="ml-2 list-inside list-decimal space-y-1">
                  <li>Check your email inbox (and spam folder)</li>
                  <li>Click the password reset link in the email</li>
                  <li>Enter your new password</li>
                  <li>Sign in with your new password</li>
                </ol>
              </div>

              <div className="rounded-lg border border-border bg-muted p-3 text-[13px] leading-[1.45] text-muted-foreground">
                <strong className="font-medium text-foreground">Security note:</strong> The
                reset link expires in 1 hour. If you didn't request this reset, you can safely
                ignore this email.
              </div>

              <Button onClick={handleClose} className="w-full">
                Got it
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
