import { REGEXP_ONLY_DIGITS } from 'input-otp';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

interface CodeInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  label?: string;
}

/** Six boxes for the code from the authenticator app (design canvas: "6-digit code"). */
export function CodeInput({ id, value, onChange, onComplete, invalid, disabled, label = '6-digit code' }: CodeInputProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <InputOTP
        id={id}
        maxLength={6}
        value={value}
        onChange={onChange}
        onComplete={onComplete}
        pattern={REGEXP_ONLY_DIGITS}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        disabled={disabled}
        containerClassName="w-full"
        data-testid={id}
      >
        <InputOTPGroup className="grid w-full grid-cols-6 gap-2">
          {Array.from({ length: 6 }, (_, index) => (
            <InputOTPSlot
              key={index}
              index={index}
              className={cn(
                'h-14 w-full rounded-xl border bg-card font-mono text-2xl first:rounded-xl first:border last:rounded-xl',
                invalid ? 'border-destructive' : 'border-border',
              )}
            />
          ))}
        </InputOTPGroup>
      </InputOTP>
    </div>
  );
}
