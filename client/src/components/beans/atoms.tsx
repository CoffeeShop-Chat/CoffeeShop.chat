import React from "react";
import { cn } from "@/lib/utils";

// Shared Café Quotidien atoms for the Beans surface. Mirrors the local helpers
// in pages/duels.tsx (kept consistent with that established port) — small,
// token-mapped primitives, no new design tokens.

// Coffee-bean currency mark — inline glyph in the spirit of the landing CoffeeMark.
// Colour follows the surrounding text colour (use text-primary for the crema accent).
export function BeanGlyph({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={cn("shrink-0 text-primary", className)}
    >
      <ellipse cx="12" cy="12" rx="7.5" ry="9.5" transform="rotate(35 12 12)" fill="currentColor" />
      <path
        d="M8.5 7.5 C12 11, 12 13, 15.5 16.5"
        stroke="hsl(var(--background))"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.8"
      />
    </svg>
  );
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <div className="font-mono text-[10px] uppercase tracking-eyebrow text-crema-text">
      —— {children} ——
    </div>
  );
}

export function MonoCap({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("font-mono text-[9.5px] uppercase tracking-cap text-muted-foreground", className)}>
      {children}
    </span>
  );
}

export function SectionHead({ label, trailing }: { label: string; trailing?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 mb-1.5 mt-1">
      <MonoCap>{label}</MonoCap>
      <span className="flex-1 h-px bg-border" />
      {trailing}
    </div>
  );
}

// A passport-stamp chip. `tone` recolours the border/text for status stamps.
export function Stamp({
  children,
  tone = "default",
  className,
}: {
  children: React.ReactNode;
  tone?: "default" | "crema" | "success" | "danger";
  className?: string;
}) {
  const tones: Record<string, string> = {
    default: "border-border text-muted-foreground",
    crema: "border-primary text-primary",
    success: "border-success text-success",
    danger: "border-destructive text-destructive",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-stamp border px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-cap whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function PrimaryButton({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-2.5 rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground transition-transform min-h-[44px]",
        "hover:bg-crema-deep hover:-translate-y-px active:translate-y-0 active:bg-crema-deep",
        "disabled:opacity-50 disabled:pointer-events-none",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function GhostButton({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-md border border-border bg-transparent px-4 py-3 font-medium text-foreground min-h-[44px]",
        "hover:bg-accent hover:text-accent-foreground hover:border-transparent active:bg-accent disabled:opacity-50 disabled:pointer-events-none",
        className,
      )}
    >
      {children}
    </button>
  );
}
