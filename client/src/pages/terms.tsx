import { useState, useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { MktPage } from '@/components/marketing/MktPage';
import { PolicyLink } from '@/components/marketing/PolicyLink';
import { linkArchivePath, policyDateLabel } from '@/lib/policyPages';

export default function Terms() {
  const [tosContent, setTosContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch('/TOS.md')
      .then(response => response.text())
      .then(text => {
        setTosContent(text);
        setIsLoading(false);
      })
      .catch(error => {
        console.error('Error loading TOS:', error);
        setTosContent('Failed to load Terms of Service. Please try again later.');
        setIsLoading(false);
      });
  }, []);

  return (
    <MktPage eyebrow="legal · /terms" title="Terms of service" updated={policyDateLabel(tosContent)}>
      {isLoading ? (
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span className="font-mono text-[11px] uppercase tracking-cap">
            Loading terms of service…
          </span>
        </div>
      ) : (
        <article className="prose prose-sm max-w-[720px] text-muted-foreground dark:prose-invert prose-headings:font-display prose-headings:font-medium prose-headings:text-foreground prose-strong:text-foreground prose-a:text-primary">
          <ReactMarkdown components={{ a: PolicyLink }}>{linkArchivePath(tosContent)}</ReactMarkdown>
        </article>
      )}
    </MktPage>
  );
}
