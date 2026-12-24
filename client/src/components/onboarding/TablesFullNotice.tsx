import { Clock } from "lucide-react";
import { useSignupFull } from "@/hooks/useSignupFull";

/**
 * One-line, non-blocking notice on the sign-up steps while every place is
 * taken. Finishing the form is still worthwhile: the hold screen then seats
 * the visitor when a place opens. Renders nothing when there is room.
 */
export function TablesFullNotice({ className = "" }: { className?: string }) {
  const full = useSignupFull();
  if (!full) return null;
  return (
    <div
      role="status"
      data-testid="notice-tables-full"
      className={`flex items-start gap-2.5 rounded-lg bg-accent px-3.5 py-3 text-[13.5px] leading-snug text-accent-foreground ${className}`}
    >
      <Clock aria-hidden="true" className="mt-px h-[18px] w-[18px] flex-none" />
      <span>All tables are full right now. Carry on — we&apos;ll seat you as soon as one opens.</span>
    </div>
  );
}
