// Coffee-cup logo (editorial line-art + animated steam) — ported from the
// "Café Quotidien" design export (screen-landing.jsx / phone.jsx CoffeeMark).
// Crema-coloured steam (--primary) over an ink (--foreground) line-art cup.
export function CoffeeMark({ size = 76, steam = true }: { size?: number; steam?: boolean }) {
  return (
    <svg
      className="cs-cup"
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      role="img"
      aria-label="Coffeeshop"
    >
      {steam && (
        <g className="cup-steam stroke-primary" strokeWidth="2.6" strokeLinecap="round">
          <path d="M37 33 C32 27 43 23 37 15" />
          <path d="M48 33 C43 26 54 22 48 13" />
          <path d="M59 33 C54 27 65 23 59 15" />
        </g>
      )}
      <ellipse cx="48" cy="42" rx="15" ry="3.4" className="fill-primary" />
      <g className="stroke-foreground" strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round">
        <ellipse cx="48" cy="42" rx="20" ry="5" />
        <path d="M29 43 L33 70 Q34 75 40 75 L56 75 Q62 75 63 70 L67 43" />
        <path d="M67 48 Q80 48 80 58 Q80 67 64 67" />
        <path d="M26 83 L70 83" />
      </g>
    </svg>
  );
}
