import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { fetchSourceLink, type SourceLink } from '@/lib/sourceLink';

/**
 * "Source code" for the marketing footer: a link to where this server says its
 * source is. Renders nothing when the server gives no link. The licence is named
 * in the footer's own line, beside this.
 */
export function SourceCodeLink() {
  const [link, setLink] = useState<SourceLink | null>(null);

  useEffect(() => {
    let current = true;
    fetchSourceLink().then((found) => {
      if (current) setLink(found);
    });
    return () => {
      current = false;
    };
  }, []);

  if (!link) return null;

  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-sm text-crema-text underline underline-offset-4 hover:text-foreground"
      data-testid="link-source-code"
    >
      Source code
      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
    </a>
  );
}
