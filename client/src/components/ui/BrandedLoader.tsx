/**
 * Café Quotidien full-screen loading state (handoff copy.md §Loading). Replaces
 * generic spinners on route-level Suspense fallbacks with a branded "brewing"
 * beat — three bouncing dots (not a spinner) + an editorial line. Token-driven,
 * so it themes for light/dark.
 */
export function BrandedLoader({
  label = 'Loading the room…',
  sub = 'fetching nearby · about 1s',
}: {
  label?: string;
  sub?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-screen flex-col items-center justify-center gap-3.5 bg-background px-5 text-center"
    >
      <div className="flex gap-1.5 motion-reduce:hidden" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-2 w-2 rounded-full bg-primary animate-typing"
            style={{ animationDelay: `${i * 0.16}s` }}
          />
        ))}
      </div>
      <div className="font-display text-2xl font-medium leading-none text-foreground">{label}</div>
      <div className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">{sub}</div>
    </div>
  );
}
