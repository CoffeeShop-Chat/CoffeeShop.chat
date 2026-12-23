// Editorial location glyphs (design assets: client/public/assets/icons/*.svg),
// inlined so their currentColor strokes follow the surrounding text colour.
export function LocalRings({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 34 34" fill="none" className={className} aria-hidden="true">
      <circle cx="17" cy="17" r="15" stroke="currentColor" strokeWidth="1" strokeDasharray="2 3" opacity=".4" />
      <circle cx="17" cy="17" r="10" stroke="currentColor" strokeWidth="1" opacity=".7" />
      <circle cx="17" cy="17" r="3" fill="currentColor" />
    </svg>
  );
}
export function CityGlobe({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="1.2" className={className} aria-hidden="true">
      <circle cx="17" cy="17" r="13" />
      <path d="M4 17h26M17 4a18 18 0 0 1 0 26M17 4a18 18 0 0 0 0 26" />
      <circle cx="17" cy="17" r="2.5" fill="currentColor" stroke="none" />
    </svg>
  );
}
export function Constellation({ className = '' }: { className?: string }) {
  const dots = [
    [6, 8, 1.8, 0.4], [14, 5, 1.2, 0.55], [22, 9, 1.2, 0.7], [28, 15, 1.8, 0.85],
    [24, 22, 1.2, 0.4], [16, 26, 1.2, 0.55], [8, 22, 1.8, 0.7], [5, 16, 1.2, 0.85],
    [15, 15, 1.2, 0.4], [20, 17, 1.8, 0.55],
  ];
  return (
    <svg viewBox="0 0 34 34" fill="none" className={className} aria-hidden="true">
      {dots.map(([cx, cy, r, o], i) => (
        <circle key={i} cx={cx} cy={cy} r={r} fill="currentColor" opacity={o} />
      ))}
    </svg>
  );
}
