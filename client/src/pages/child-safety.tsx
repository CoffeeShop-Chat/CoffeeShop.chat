import { useState, useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { MktPage } from '@/components/marketing/MktPage';
import { PolicyLink } from '@/components/marketing/PolicyLink';
import { policyDateLabel } from '@/lib/policyPages';

export default function ChildSafety() {
  const [content, setContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch('/CHILD-SAFETY.md')
      .then(response => response.text())
      .then(text => {
        setContent(text);
        setIsLoading(false);
      })
      .catch(error => {
        console.error('Error loading Child Safety Policy:', error);
        setContent('Failed to load the Child Safety Policy. Please try again later.');
        setIsLoading(false);
      });
  }, []);

  return (
    <MktPage eyebrow="legal · /child-safety" title="Child safety policy" updated={policyDateLabel(content)}>
      {isLoading ? (
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span className="font-mono text-[11px] uppercase tracking-cap">
            Loading child safety policy…
          </span>
        </div>
      ) : (
        <article className="prose prose-sm max-w-[720px] text-muted-foreground dark:prose-invert prose-headings:font-display prose-headings:font-medium prose-headings:text-foreground prose-strong:text-foreground prose-a:text-primary">
          <ReactMarkdown components={{ a: PolicyLink }}>{content}</ReactMarkdown>
        </article>
      )}
    </MktPage>
  );
}
