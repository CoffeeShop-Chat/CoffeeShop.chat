import type { AnchorHTMLAttributes } from 'react';
import { policyHref } from '@/lib/policyPages';

/**
 * A link inside a rendered policy. The documents link to each other as files
 * (`/PRIVACY.md`, `/legal/archive/….md`); on the website those lead to the
 * rendered pages instead. Pass it to ReactMarkdown as `components={{ a: PolicyLink }}`.
 */
export function PolicyLink(props: AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) {
  // ReactMarkdown also passes the syntax node; it is not an attribute.
  const anchor = { ...props };
  delete anchor.node;
  return <a {...anchor} href={policyHref(props.href)} />;
}
