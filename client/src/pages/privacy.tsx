import { useState, useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AnalyticsConsentSwitch } from '@/components/AnalyticsConsent';
import { MktPage } from '@/components/marketing/MktPage';
import { PolicyLink } from '@/components/marketing/PolicyLink';
import { linkArchivePath, policyDateLabel } from '@/lib/policyPages';

export default function Privacy() {
  const [privacyContent, setPrivacyContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch('/PRIVACY.md')
      .then(response => response.text())
      .then(text => {
        setPrivacyContent(text);
        setIsLoading(false);
      })
      .catch(error => {
        console.error('Error loading Privacy Policy:', error);
        setPrivacyContent('Failed to load Privacy Policy. Please try again later.');
        setIsLoading(false);
      });
  }, []);

  return (
    <MktPage eyebrow="legal · /privacy" title="Privacy, plainly." updated={policyDateLabel(privacyContent)}>
      <div className="mb-8 max-w-[720px] empty:hidden"><AnalyticsConsentSwitch /></div>
      {isLoading ? (
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span className="font-mono text-[11px] uppercase tracking-cap">
            Loading privacy policy…
          </span>
        </div>
      ) : (
        <article className="prose prose-sm max-w-[720px] text-muted-foreground dark:prose-invert prose-headings:font-display prose-headings:font-medium prose-headings:text-foreground prose-strong:text-foreground prose-a:text-primary prose-table:block prose-table:overflow-x-auto prose-td:min-w-[7rem] prose-td:align-top prose-th:text-foreground">
          {/* remark-gfm: without it the policy's tables show as raw "| … |" text. */}
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: PolicyLink }}>{linkArchivePath(privacyContent)}</ReactMarkdown>
        </article>
      )}
    </MktPage>
  );
}
