/** Café Quotidien badge seal — a small stamped rosette. Secondary to the badge
 *  name (text-first); inherits the chip's `currentColor` (crema) when active.
 *  `dormant` renders a muted outline-only variant. From the Claude Design pass
 *  (docs/design/2026-07-06-trivia-badges-design-prompt.md, element 1). */
export function Seal({
  size = 11,
  dormant = false,
  className = '',
}: {
  size?: number;
  dormant?: boolean;
  className?: string;
}) {
  const rosette =
    'M12 1.5l2.1 1.6 2.6-.5 1 2.5 2.4 1.1-.4 2.6 1.6 2.1-1.6 2.1.4 2.6-2.4 1.1-1 2.5-2.6-.5L12 22.5l-2.1-1.6-2.6.5-1-2.5-2.4-1.1.4-2.6L2.7 12l1.6-2.1-.4-2.6 2.4-1.1 1-2.5 2.6.5z';
  const check = 'M9.6 12l1.6 1.6 3.2-3.4';

  if (dormant) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={`flex-none text-muted-foreground ${className}`}>
        <path d={rosette} fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" opacity="0.7" />
        <path d={check} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={`flex-none ${className}`}>
      <path d={rosette} fill="currentColor" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="4.4" className="fill-background" opacity="0.9" />
      <path d={check} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}
