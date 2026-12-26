import { useEffect } from 'react';
import { BarChart3 } from 'lucide-react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { analyticsPath } from '@/lib/analytics';
import { analyticsAllowed, removeAnalyticsCookies, setAnalyticsChoice, useAnalyticsConsent, useChatOpen } from '@/lib/analyticsConsent';

// One style for both, so neither answer is pushed.
const answer = 'h-11 border-muted-foreground';

/**
 * Asks once whether Google Analytics may run. Both answers look the same and
 * take one tap; nothing waits for an answer, and no answer means no. Hidden
 * while a chat is open, where it would cover the message field.
 */
export function AnalyticsConsentBanner() {
  const { choice, offered } = useAnalyticsConsent();
  const chatOpen = useChatOpen();
  const [location] = useLocation();

  // Clears cookies left from before we asked.
  useEffect(() => { if (!analyticsAllowed()) removeAnalyticsCookies(); }, []);

  if (!offered || choice || chatOpen || !analyticsPath(location)) return null;
  return (
    <>
      {/* Room to scroll the page's last button clear of the box, where the two overlap. */}
      <div aria-hidden="true" className="h-[310px] xl:hidden" />
      <section
        aria-labelledby="analytics-consent-title"
        className="fixed inset-x-3 bottom-3 z-40 rounded-lg border border-border bg-card p-4 text-foreground shadow-lg sm:bottom-6 sm:left-auto sm:right-6 sm:w-[376px]"
        data-testid="analytics-consent"
      >
        <div className="font-mono text-[10.5px] uppercase leading-4 tracking-eyebrow text-crema-text">Your choice</div>
        <h2 id="analytics-consent-title" className="mt-0.5 font-display text-xl font-medium leading-[26px]">May we count your visit?</h2>
        <p className="mt-1.5 text-[13.5px] leading-5 text-muted-foreground">
          Google Analytics would tell us which pages and features people use. Google gets your IP address and
          country, sets cookies, and may process this outside Bangladesh. It never gets your messages or
          username. Everything works the same if you say no. Change your mind any time on the{' '}
          <a href="/privacy" className="text-crema-text underline">Privacy page</a>.
        </p>
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <Button variant="outline" className={answer} onClick={() => setAnalyticsChoice('no')} data-testid="analytics-no">No thanks</Button>
          <Button variant="outline" className={answer} onClick={() => setAnalyticsChoice('yes')} data-testid="analytics-yes">Allow</Button>
        </div>
      </section>
    </>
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
