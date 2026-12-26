// The CoffeeShop mark: a cup that is also a speech bubble. One drawing on a
// 24 x 24 grid, shared with the app icon, the tab icon and the Android status
// bar icon (scripts/renderBrandAssets.mjs writes the static files;
// tests/unit/cupMark.test.ts keeps every copy on the same paths).
//
// Two cuts:
//   display (40 px and up) — ink cup, three thin wisps of steam in crema.
//   glyph   (under 40 px)  — two thick wisps, everything in the text colour.
//
// Design: docs/design/2026-12-25-cup-mark-claude-design-prompt.md

export const CUP_PATH = 'M4.5 9.5h12V15a4.5 4.5 0 0 1-4.5 4.5H9.5L6 22v-3.2A4.5 4.5 0 0 1 4.5 15z';
export const HANDLE_PATH = 'M16.5 11h1a2.3 2.3 0 0 1 0 4.6h-1';
export const STEAM_GLYPH_PATHS = ['M8.5 3c-1 1.2 1 2.3 0 3.6', 'M12.5 3c-1 1.2 1 2.3 0 3.6'];
export const STEAM_DISPLAY_PATHS = [
  'M7.5 7.6C6.3 6.1 8.9 5.1 7.5 3.1',
  'M10.5 7.6C9.3 5.9 11.9 4.9 10.5 2.6',
  'M13.5 7.6C12.3 6.1 14.9 5.1 13.5 3.1',
];

type CoffeeMarkProps = {
  size?: number;
  cut?: 'display' | 'glyph';
  /** Rising steam. Display cut only; the landing page is the one place it moves. */
  animated?: boolean;
  /** True when the name is written right beside the mark, so it is not read out twice. */
  decorative?: boolean;
  className?: string;
};

export function CoffeeMark({
  size = 76,
  cut = 'display',
  animated = false,
  decorative = false,
  className,
}: CoffeeMarkProps) {
  const display = cut === 'display';
  const classes = ['cs-cup', animated && display ? 'cs-cup-live' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  const label = decorative
    ? ({ 'aria-hidden': true } as const)
    : ({ role: 'img', 'aria-label': 'Coffeeshop' } as const);

  return (
    <svg
      className={classes}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      data-cut={cut}
      {...label}
    >
      {display ? (
        <g className="cup-steam stroke-primary" strokeWidth="1.3" strokeLinecap="round">
          {STEAM_DISPLAY_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      ) : (
        <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          {STEAM_GLYPH_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      )}
      <path d={CUP_PATH} className={display ? 'fill-foreground' : undefined} fill={display ? undefined : 'currentColor'} />
      <path
        d={HANDLE_PATH}
        className={display ? 'stroke-foreground' : undefined}
        stroke={display ? undefined : 'currentColor'}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
