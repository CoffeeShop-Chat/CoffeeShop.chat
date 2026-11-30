import { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type Tone = 'neutral' | 'success' | 'danger';

// Café Quotidien auth/result screen (handoff screen-auth.jsx): a centered
// medallion + em-dash eyebrow + display title + body, on the paper background.
// No white card, no gradient — themes for light/dark via tokens.
const medallionTone: Record<Tone, string> = {
  neutral: 'border-border bg-muted text-muted-foreground',
  success: 'border-primary bg-primary text-primary-foreground',
  danger: 'border-destructive bg-destructive/10 text-destructive',
};

export function AuthStatusScreen({
  tone = 'neutral',
  eyebrow,
  title,
  icon,
  children,
}: {
  tone?: Tone;
  eyebrow: string;
  title: string;
  icon: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <div className="flex w-full max-w-md flex-col items-center text-center">
        <div className={cn('mb-5 grid h-24 w-24 place-items-center rounded-3xl border', medallionTone[tone])}>
          {icon}
        </div>
        <div className="mb-2 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
          —— {eyebrow} ——
        </div>
        <h1 className="mb-2.5 font-display text-[34px] font-medium leading-none text-foreground">
          {title}
        </h1>
        {children && (
          <div className="flex w-full max-w-[320px] flex-col items-center gap-5 text-[15px] leading-[1.45] text-muted-foreground">
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
