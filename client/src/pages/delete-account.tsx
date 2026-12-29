import { useState, useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { MktPage } from '@/components/marketing/MktPage';
import { PolicyLink } from '@/components/marketing/PolicyLink';

export default function DeleteAccount() {
  const [content, setContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch('/DELETE-ACCOUNT.md')
      .then(response => response.text())
      .then(text => {
        setContent(text);
        setIsLoading(false);
      })
      .catch(error => {
        console.error('Error loading the account deletion page:', error);
        setContent('This page could not be loaded. Please try again later, or write to privacy@coffeeshop.chat to delete your account.');
        setIsLoading(false);
      });
  }, []);

  return (
    <MktPage eyebrow="legal · /delete-account" title="Delete your account">
      {isLoading ? (
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span className="font-mono text-[11px] uppercase tracking-cap">
            Loading…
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
