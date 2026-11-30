import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Mail, Lock, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { useLocation } from 'wouter';

interface LoginModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onForgotPassword?: () => void;
}

export function LoginModal({ open, onOpenChange, onForgotPassword }: LoginModalProps) {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [authMethod, setAuthMethod] = useState<'password' | 'magic-link'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState<'input' | 'magic-link-sent'>('input');

  const passwordLoginMutation = useMutation({
    mutationFn: async (data: { email: string; password: string }) => {
      const response = await apiRequest('POST', '/api/auth/login', data);
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Login successful",
        description: `Welcome back, ${data.username || 'user'}!`,
      });
      handleClose();
      // Refresh the page to load the authenticated user's data
      window.location.reload();
    },
    onError: (error: any) => {
      toast({
        title: "Login failed",
        description: error.message || "Invalid email or password",
        variant: "destructive",
      });
    },
  });

  const magicLinkMutation = useMutation({
    mutationFn: async (data: { email: string }) => {
      const response = await apiRequest('POST', '/api/auth/magic-link', data);
      return response.json();
    },
    onSuccess: () => {
      setStep('magic-link-sent');
    },
    onError: (error: any) => {
      toast({
        title: "Failed to send magic link",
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

    if (authMethod === 'password') {
      if (!password) {
        toast({
          title: "Password required",
          description: "Please enter your password",
          variant: "destructive",
        });
        return;
      }
      passwordLoginMutation.mutate({ email, password });
    } else {
      magicLinkMutation.mutate({ email });
    }
  };

  const handleClose = () => {
    setStep('input');
    setEmail('');
    setPassword('');
    setAuthMethod('password');
    setShowPassword(false);
    onOpenChange(false);
  };

  const handleForgotPassword = () => {
    handleClose();
    onForgotPassword?.();
  };

  const isLoading = passwordLoginMutation.isPending || magicLinkMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[500px]">
        {step === 'input' ? (
          <>
            <DialogHeader>
              <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— welcome back ——</div>
              <DialogTitle className="font-display text-3xl font-normal leading-none">Pull up a chair.</DialogTitle>
              <DialogDescription>
                Sign in with your email — you stay anonymous to everyone else.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label htmlFor="login-email">Email Address</Label>
                <Input
                  id="login-email"
                  type="email"
                  placeholder="your@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <Tabs value={authMethod} onValueChange={(v) => setAuthMethod(v as 'password' | 'magic-link')}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="password">Password</TabsTrigger>
                  <TabsTrigger value="magic-link">Magic Link</TabsTrigger>
                </TabsList>

                <TabsContent value="password" className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="login-password">Password</Label>
                      <button
                        type="button"
                        onClick={handleForgotPassword}
                        className="text-xs text-primary hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Input
                        id="login-password"
                        type={showPassword ? "text" : "password"}
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required={authMethod === 'password'}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4 text-muted-foreground" />
                        ) : (
                          <Eye className="h-4 w-4 text-muted-foreground" />
                        )}
                      </Button>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="magic-link" className="space-y-3">
                  <Alert>
                    <Mail className="h-4 w-4" />
                    <AlertDescription>
                      We'll email you a secure login link. Click it to sign in instantly!
                    </AlertDescription>
                  </Alert>
                </TabsContent>
              </Tabs>

              <div className="flex gap-2 pt-4">
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <>Signing in...</>
                  ) : authMethod === 'password' ? (
                    <>
                      <Lock className="w-4 h-4 mr-2" />
                      Sign In
                    </>
                  ) : (
                    <>
                      <Mail className="w-4 h-4 mr-2" />
                      Send Magic Link
                    </>
                  )}
                </Button>
                <Button type="button" variant="outline" onClick={handleClose}>
                  Cancel
                </Button>
              </div>

              <div className="text-center text-sm text-muted-foreground pt-2">
                New here?{' '}
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    setLocation('/');
                  }}
                  className="text-primary hover:underline font-medium"
                >
                  Create one
                </button>
              </div>
            </form>
          </>
        ) : (
          <>
            <DialogHeader>
              <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— one-tap link sent ——</div>
              <DialogTitle className="flex items-center gap-2 font-display text-3xl font-normal leading-none">
                <CheckCircle2 className="h-6 w-6 text-success" />
                Check your inbox.
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <Alert>
                <Mail className="h-4 w-4" />
                <AlertDescription>
                  We've sent a magic link to <strong>{email}</strong>
                </AlertDescription>
              </Alert>

              <div className="space-y-2 text-sm text-muted-foreground">
                <p className="font-medium">Next steps:</p>
                <ol className="list-decimal list-inside space-y-1 ml-2">
                  <li>Check your email inbox (and spam folder)</li>
                  <li>Click the magic link in the email</li>
                  <li>You'll be signed in automatically!</li>
                </ol>
              </div>

              <div className="rounded-lg border border-primary bg-accent p-3 text-sm">
                <p className="text-accent-foreground">
                  <strong>Note:</strong> The link expires in 15 minutes for security.
                  If you don't see the email, check your spam folder.
                </p>
              </div>

              <Button onClick={handleClose} className="w-full bg-primary text-primary-foreground hover:bg-crema-deep">
                Got it!
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
