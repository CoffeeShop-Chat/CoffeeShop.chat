import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

/** The always-visible warning wherever a network-wide action can start. */
export default function SharedNetworkCaution({ children }: { children?: ReactNode }) {
  return (
    <div role="note" className="flex items-start gap-2 rounded-xl border border-warn bg-warn/10 p-3">
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-warn-text" aria-hidden="true" />
      <p className="text-[13px] leading-snug text-warn-text">
        {children ?? "A shared network — a café's Wi-Fi, a campus, a mobile carrier — can hold many real people. Check before banning."}
      </p>
    </div>
  );
}
