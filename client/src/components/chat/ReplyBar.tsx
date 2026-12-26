import { Mic, Reply, X } from 'lucide-react';

interface ReplyBarProps {
  /** "Replying to WildLion10" */
  label: string;
  /** One line of the message being answered. */
  text: string;
  voice?: boolean;
  onCancel: () => void;
}

/** The bar above the text box while a reply is being written. */
export function ReplyBar({ label, text, voice = false, onCancel }: ReplyBarProps) {
  return (
    <div className="flex items-center gap-2.5 border-t border-border bg-card py-1 pl-4 pr-1" data-testid="reply-bar">
      <Reply className="h-5 w-5 flex-none text-crema-text" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-mono text-[10.5px] uppercase tracking-[0.1em] text-crema-text">{label}</span>
        <span className="flex min-w-0 items-center gap-1 text-[13px] leading-snug text-muted-foreground">
          {voice && <Mic className="h-3.5 w-3.5 flex-none" aria-hidden="true" />}
          <span className="truncate">{text}</span>
        </span>
      </div>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel reply"
        className="grid h-11 w-11 flex-none place-items-center rounded-full text-muted-foreground hover:text-foreground"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
