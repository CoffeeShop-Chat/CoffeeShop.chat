import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Top-level error boundary — the backstop for uncaught render/lifecycle errors
 * anywhere below it. Without this, a thrown error unmounts the whole React tree
 * and the user is left staring at a blank page with no way out. The fallback is
 * a self-contained editorial screen (no UserContext / router / theme-hook
 * dependencies, so it still renders even when one of those is what crashed) and
 * offers a reload, which re-mounts a clean tree.
 *
 * Reset is intentionally reload-only: once a render has thrown we can't trust the
 * in-memory state, so we rebuild from scratch rather than retry in place.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Surface for local debugging + any log drain. (Client-side Sentry could be
    // captured here if it's ever added — the app only ships @sentry/node today.)
    console.error("Uncaught render error:", error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="min-h-screen bg-background text-foreground">
        <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-5 pb-10">
          <header className="flex items-center justify-between pt-5">
            <span className="w-9" />
            <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">error · 500</div>
            <span className="w-9" />
          </header>

          <div className="flex flex-1 flex-col items-center justify-center pb-16 text-center">
            {/* Coffee-ring stain (mirrors the 404 screen) */}
            <div className="relative mb-6">
              <svg width="180" height="180" viewBox="0 0 180 180" aria-hidden="true">
                <circle cx="90" cy="90" r="70" fill="none" stroke="hsl(var(--primary))" strokeWidth="1" opacity="0.45" />
                <circle cx="90" cy="90" r="62" fill="none" stroke="hsl(var(--primary))" strokeWidth="6" opacity="0.18" />
                <circle cx="90" cy="90" r="58" fill="none" stroke="hsl(var(--primary))" strokeWidth="1" opacity="0.45" />
              </svg>
              <span className="absolute inset-0 grid place-items-center font-display text-[72px] leading-none text-foreground">
                500
              </span>
            </div>

            <div className="mb-2 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— the espresso machine ——</div>
            <h1 className="mb-3 text-pretty font-display text-[34px] leading-tight">The barista broke something behind the bar.</h1>
            <p className="mb-6 max-w-[320px] text-[15px] text-muted-foreground">
              Our end. Not yours. Engineers have been paged — try again in a minute.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 font-medium text-primary-foreground transition-colors hover:bg-crema-deep"
              >
                Reload
              </button>
              <button
                onClick={() => { window.location.href = "/"; }}
                className="inline-flex items-center gap-2 rounded-md border border-border px-4 py-2.5 font-medium text-foreground transition-colors hover:border-muted-foreground"
              >
                Back to the bar
              </button>
            </div>

            <div className="mt-9 font-mono text-[10.5px] tracking-[0.14em] text-muted-foreground">
              err · {error.name || "UNCAUGHT"}
            </div>
          </div>
        </div>
      </div>
    );
  }
}
