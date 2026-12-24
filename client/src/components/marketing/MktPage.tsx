import { ReactNode } from 'react';
import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SourceCodeLink } from './SourceCodeLink';

// Café Quotidien editorial marketing shell (handoff screen-marketing.jsx `MktPage`):
// top nav (mark + About/Privacy/Terms + "Open the app"), an em-dash eyebrow,
// a Bricolage-Grotesque display title, an optional mono "Last updated" meta line,
// the article body, and a footer (copyright + status pill). Tokens only — themes
// for light/dark, no white card, no gradient.

const navLinks: Array<{ label: string; href: string }> = [
  { label: 'About', href: '/about' },
  { label: 'Privacy', href: '/privacy' },
  { label: 'Terms', href: '/terms' },
  { label: 'Child Safety', href: '/child-safety' },
];

export function MktPage({
  eyebrow,
  title,
  updated,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  updated?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Top nav */}
      <header className="flex items-center gap-4 border-b border-border px-5 py-5 md:px-10">
        <Link
          href="/"
          className="grid h-8 w-8 place-items-center rounded-xl border border-border bg-primary font-display text-lg leading-none text-primary-foreground"
        >
          c
        </Link>
        <Link href="/" className="font-display text-xl leading-none text-foreground">
          coffeeshop<span className="text-primary">.</span>
        </Link>
        <span className="flex-1" />
        <nav className="hidden items-center gap-5 text-sm text-muted-foreground sm:flex">
          {navLinks.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="transition-colors hover:text-foreground"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <Button asChild size="sm">
          <Link href="/">
            Open the app
            <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
          </Link>
        </Button>
      </header>

      {/* Header block */}
      <div className="mx-auto w-full max-w-[1100px] px-5 pb-16 pt-10 md:px-10 md:pt-12">
        <div className="mb-2.5 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
          —— {eyebrow} ——
        </div>
        <h1 className="font-display text-4xl font-medium leading-none text-foreground md:text-5xl">
          {title}
        </h1>
        {updated && (
          <div className="mt-3 font-mono text-[11px] uppercase tracking-cap text-muted-foreground">
            {updated} · reading time ~ 4 min
          </div>
        )}
        <div className="mt-8">{children}</div>
      </div>

      {/* Footer */}
      <footer className="flex flex-wrap items-center gap-3 border-t border-border bg-card px-5 py-5 md:px-10">
        <span className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
          © 2026 CoffeeShop.chat and contributors · Code under AGPL-3.0 · Name and logo reserved
        </span>
        <SourceCodeLink />
        <span className="flex-1" />
        <span className="inline-flex items-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
          <span className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
            All systems normal
          </span>
        </span>
      </footer>
    </div>
  );
}
