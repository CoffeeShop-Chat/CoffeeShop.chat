import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Mail, Lock, CheckCircle2, AlertCircle, Eye, EyeOff } from 'lucide-react';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

interface LinkEmailModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function LinkEmailModal({ open, onOpenChange }: LinkEmailModalProps) {
  const { toast } = useToast();
  const [authMethod, setAuthMethod] = useState<'password' | 'magic-link'>('magic-link');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState<'input' | 'verification-sent'>('input');

  const linkEmailMutation = useMutation({
    mutationFn: async (data: { email: string; password?: string; authMethod: string }) => {
      const response = await apiRequest('POST', '/api/users/link-email', data);
      return response.json();
    },
    onSuccess: (data) => {
      setStep('verification-sent');
      toast({
        title: "Verification email sent",
        description: `Check your inbox at ${email}`,
      });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to link email",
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

    if (authMethod === 'password' && !password) {
      toast({
        title: "Password required",
        description: "Please enter a password",
        variant: "destructive",
      });
      return;
    }

    linkEmailMutation.mutate({
      email,
      password: authMethod === 'password' ? password : undefined,
      authMethod,
    });
  };

  const handleClose = () => {
    setStep('input');
    setEmail('');
    setPassword('');
    setAuthMethod('magic-link');
    onOpenChange(false);
  };

  const getPasswordStrength = (pwd: string) => {
    if (pwd.length === 0) return { strength: 0, label: '', color: '' };

    let strength = 0;
    if (pwd.length >= 12) strength++;
    if (/[a-z]/.test(pwd)) strength++;
    if (/[A-Z]/.test(pwd)) strength++;
    if (/[0-9]/.test(pwd)) strength++;
    if (/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(pwd)) strength++;

    if (strength <= 2) return { strength, label: 'Weak', color: 'bg-destructive/100' };
    if (strength <= 3) return { strength, label: 'Medium', color: 'bg-warn' };
    if (strength <= 4) return { strength, label: 'Strong', color: 'bg-success/100' };
    return { strength, label: 'Very Strong', color: 'bg-success' };
  };

  const passwordStrength = authMethod === 'password' ? getPasswordStrength(password) : null;

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[500px]">
        {step === 'input' ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Mail className="w-5 h-5 text-primary" />
                Link Email Address
              </DialogTitle>
              <DialogDescription>
                Add email to enable cross-device login and account recovery
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email Address</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="your@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <Tabs value={authMethod} onValueChange={(v) => setAuthMethod(v as 'password' | 'magic-link')}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="magic-link">Magic Link</TabsTrigger>
                  <TabsTrigger value="password">Password</TabsTrigger>
                </TabsList>

                <TabsContent value="magic-link" className="space-y-3">
                  <Alert>
                    <CheckCircle2 className="h-4 w-4" />
                    <AlertDescription>
                      We'll email you a secure login link whenever you want to sign in. No password needed!
                    </AlertDescription>
                  </Alert>
                </TabsContent>

                <TabsContent value="password" className="space-y-3">
                  <div className="space-y-2">
                    <Label htmlFor="password">Create Password</Label>
                    <div className="relative">
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        placeholder="Enter a strong password"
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

                    {password && passwordStrength && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span>Password Strength:</span>
                          <span className="font-medium">{passwordStrength.label}</span>
                        </div>
                        <div className="h-2 bg-muted rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all ${passwordStrength.color}`}
                            style={{ width: `${(passwordStrength.strength / 5) * 100}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <p className="text-xs text-muted-foreground">
                      Minimum 12 characters with uppercase, lowercase, numbers, and special characters
                    </p>
                  </div>
                </TabsContent>
              </Tabs>

              <div className="flex gap-2 pt-4">
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={linkEmailMutation.isPending}
                >
                  {linkEmailMutation.isPending ? (
                    <>Sending...</>
                  ) : (
                    <>
                      <Mail className="w-4 h-4 mr-2" />
                      Send Verification Email
                    </>
                  )}
                </Button>
                <Button type="button" variant="outline" onClick={handleClose}>
                  Cancel
                </Button>
              </div>
            </form>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-success">
                <CheckCircle2 className="w-5 h-5" />
                Verification Email Sent!
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <Alert>
                <Mail className="h-4 w-4" />
                <AlertDescription>
                  We've sent a verification link to <strong>{email}</strong>
                </AlertDescription>
              </Alert>

              <div className="space-y-2 text-sm text-muted-foreground">
                <p className="font-medium">Next steps:</p>
                <ol className="list-decimal list-inside space-y-1 ml-2">
                  <li>Check your email inbox (and spam folder)</li>
                  <li>Click the verification link in the email</li>
                  <li>Your email will be verified and ready to use!</li>
                </ol>
              </div>

              <div className="bg-accent border border-primary rounded-lg p-3 text-sm">
                <p className="text-accent-foreground">
                  💡 <strong>Tip:</strong> The verification link expires in 24 hours.
                  If you don't see the email, check your spam folder.
                </p>
              </div>

              <Button onClick={handleClose} className="w-full">
                Got it!
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
