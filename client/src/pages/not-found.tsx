import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

export default function NotFound() {
  const [, setLocation] = useLocation();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-5 pb-10">
        <header className="flex items-center justify-between pt-5">
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 rounded-stamp border-border text-muted-foreground hover:text-foreground"
            onClick={() => setLocation("/")}
            aria-label="Go back"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="font-mono text-[11px] uppercase tracking-cap text-muted-foreground">page · 404</div>
          <span className="w-9" />
        </header>

        <div className="flex flex-1 flex-col items-center justify-center pb-16 text-center">
          {/* Coffee-ring stain with 404 */}
          <div className="relative mb-6">
            <svg width="180" height="180" viewBox="0 0 180 180" aria-hidden="true">
              <circle cx="90" cy="90" r="70" fill="none" stroke="hsl(var(--primary))" strokeWidth="1" opacity="0.45" />
              <circle cx="90" cy="90" r="62" fill="none" stroke="hsl(var(--primary))" strokeWidth="6" opacity="0.18" />
              <circle cx="90" cy="90" r="58" fill="none" stroke="hsl(var(--primary))" strokeWidth="1" opacity="0.45" />
            </svg>
            <span className="absolute inset-0 grid place-items-center font-display text-[96px] leading-none text-foreground">
              404
            </span>
          </div>

          <div className="mb-2 font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">—— off the menu ——</div>
          <h1 className="mb-3 text-pretty font-display text-[40px] leading-none">
            This corner of the café doesn't exist.
          </h1>
          <p className="mb-6 max-w-[320px] text-[15px] text-muted-foreground">
            Maybe you mistyped the address — or the table got cleared. Pull up another seat.
          </p>

          <Button
            onClick={() => setLocation("/")}
            className="gap-2 rounded-md bg-primary text-primary-foreground hover:bg-crema-deep"
          >
            <ArrowLeft className="h-4 w-4" /> Back to the bar
          </Button>

          <div className="mt-9 font-mono text-[10.5px] tracking-[0.14em] text-muted-foreground">
            err · NO_TABLE_FOUND
          </div>
        </div>
      </div>
    </div>
  );
}
