import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useParams } from 'wouter';
import { Button } from '@/components/ui/button';
import { MktPage } from '@/components/marketing/MktPage';
import { PolicyLink } from '@/components/marketing/PolicyLink';
import { archiveDocumentUrl, looksLikeMarkdown } from '@/lib/policyPages';

// Past versions of the Terms, the Privacy Policy and the Child Safety Policy.
// `/legal/archive` renders the list (client/public/legal/archive/index.md) and
// `/legal/archive/<name>` one version from the same folder. The current Terms
// and Privacy Policy both point here.

type Loaded = { state: 'loading' } | { state: 'ready'; text: string } | { state: 'missing' };

const INDEX = '/legal/archive/index.md';
const inlineLink = 'text-primary underline underline-offset-4';

export default function LegalArchive() {
  const { name } = useParams<{ name?: string }>();
  const url = name ? archiveDocumentUrl(name) : INDEX;
  const [attempt, setAttempt] = useState(0);
  const [doc, setDoc] = useState<Loaded>({ state: 'loading' });

  useEffect(() => {
    if (!url) {
      setDoc({ state: 'missing' });
      return;
    }
    let current = true;
    setDoc({ state: 'loading' });
    fetch(url)
      .then(async (response) => {
        const text = await response.text();
        if (!current) return;
        // A file that does not exist comes back as the app's own page (200, HTML).
        setDoc(
          looksLikeMarkdown(response.ok, response.headers.get('content-type'), text)
            ? { state: 'ready', text }
            : { state: 'missing' },
        );
      })
      .catch(() => {
        if (current) setDoc({ state: 'missing' });
      });
    return () => {
      current = false;
    };
  }, [url, attempt]);

  return (
    <MktPage eyebrow={name ? 'legal · archive' : 'legal · /legal/archive'} title={name ? 'Past version' : 'Policy archive'}>
      {doc.state === 'loading' && (
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span className="font-mono text-[11px] uppercase tracking-cap">Loading the archive…</span>
        </div>
      )}

      {doc.state === 'missing' && (
        <div className="max-w-[720px] text-[15px] leading-relaxed text-muted-foreground" data-testid="archive-missing">
          <p>
            {name ? 'This version could not be loaded.' : 'The archive could not be loaded.'} Check the address, or try
            again in a moment.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)} data-testid="archive-retry">
              Try again
            </Button>
            {name && (
              <a href="/legal/archive" className={inlineLink}>
                Back to the archive
              </a>
            )}
          </div>
        </div>
      )}

      {doc.state === 'ready' && (
        <>
          {name && (
            <p className="mb-8 max-w-[720px] text-[15px] leading-relaxed text-muted-foreground" data-testid="archive-past-version">
              This is a past version, kept for reference. It is not the one in force: see the current{' '}
              <a href="/terms" className={inlineLink}>Terms</a>,{' '}
              <a href="/privacy" className={inlineLink}>Privacy Policy</a> and{' '}
              <a href="/child-safety" className={inlineLink}>Child Safety Policy</a>, or go back to{' '}
              <a href="/legal/archive" className={inlineLink}>the archive</a>.
            </p>
          )}
          <article className="prose prose-sm max-w-[720px] text-muted-foreground dark:prose-invert prose-headings:font-display prose-headings:font-medium prose-headings:text-foreground prose-strong:text-foreground prose-a:text-primary prose-table:block prose-table:overflow-x-auto prose-td:min-w-[7rem] prose-td:align-top prose-th:text-foreground">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: PolicyLink }}>
              {doc.text}
            </ReactMarkdown>
          </article>
        </>
      )}
    </MktPage>
  );
}
