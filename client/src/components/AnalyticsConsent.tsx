import { useEffect } from 'react';
import { BarChart3 } from 'lucide-react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { analyticsPath } from '@/lib/analytics';
import { analyticsAllowed, removeAnalyticsCookies, setAnalyticsChoice, useAnalyticsConsent } from '@/lib/analyticsConsent';

/**
 * Asks once whether Google Analytics may run. Both answers look the same and
 * take one tap; nothing waits for an answer, and no answer means no.
 */
export function AnalyticsConsentBanner() {
  const { choice, offered } = useAnalyticsConsent();
  const [location] = useLocation();

  // Clears cookies left from before we asked.
  useEffect(() => { if (!analyticsAllowed()) removeAnalyticsCookies(); }, []);

  if (!offered || choice || !analyticsPath(location)) return null;
  return (
    <section
      aria-labelledby="analytics-consent-title"
      className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-xl rounded-lg border border-border bg-card p-4 text-foreground shadow-lg"
      data-testid="analytics-consent"
    >
      <h2 id="analytics-consent-title" className="font-display text-lg font-medium">May we count your visit?</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        With your permission, Google Analytics tells us which pages and features people use. Google gets your
        IP address and country, sets cookies, and may process this outside Bangladesh. It never gets your
        messages or username. Everything works the same if you say no, and you can change your mind on the{' '}
        <a href="/privacy" className="text-primary underline">Privacy page</a>.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => setAnalyticsChoice('no')} data-testid="analytics-no">No thanks</Button>
        <Button variant="outline" onClick={() => setAnalyticsChoice('yes')} data-testid="analytics-yes">Allow</Button>
      </div>
    </section>
  );
}

/** The same choice as a setting, on the Privacy page and in Profile → Settings. */
export function AnalyticsConsentSwitch() {
  const { choice, offered } = useAnalyticsConsent();
  if (!offered) return null;
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex items-center space-x-2">
        <BarChart3 className="h-4 w-4 shrink-0 text-muted-foreground" />
        <div>
          <p className="font-medium text-foreground">Google Analytics</p>
          <p className="text-sm text-muted-foreground">Let us count which pages and features you use</p>
        </div>
      </div>
      <Switch
        aria-label="Allow Google Analytics"
        checked={choice === 'yes'}
        onCheckedChange={(on) => setAnalyticsChoice(on ? 'yes' : 'no')}
        data-testid="switch-analytics"
      />
    </div>
  );
}
