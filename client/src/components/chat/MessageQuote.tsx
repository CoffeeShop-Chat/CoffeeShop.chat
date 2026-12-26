import { Mic } from 'lucide-react';

interface MessageQuoteProps {
  /** "You" or the other person's name. */
  name: string;
  text: string;
  voice: boolean;
  /** Whether the bubble it sits in is one of the viewer's own. */
  sent: boolean;
  /** The whole quote as one sentence, for a screen reader. */
  label: string;
  onClick: () => void;
}

/**
 * What a reply answers, at the top of its bubble. A click goes to the original.
 * On the crema bubble the quote is the bubble darkened, so the light text keeps
 * its contrast.
 */
export function MessageQuote({ name, text, voice, sent, label, onClick }: MessageQuoteProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      data-testid="message-quote"
      className={`mb-1.5 flex w-full min-w-0 flex-col gap-0.5 rounded-[10px] px-2.5 py-1.5 text-left ${
        sent ? 'bg-black/[0.18] dark:bg-black/[0.14]' : 'bg-muted'
      }`}
    >
      <span className={`truncate font-mono text-[10.5px] uppercase tracking-[0.1em] ${sent ? '' : 'text-foreground'}`}>
        {name}
      </span>
      <span className={`flex min-w-0 items-center gap-1 text-[13px] leading-snug ${sent ? '' : 'text-muted-foreground'}`}>
        {voice && <Mic className="h-3.5 w-3.5 flex-none" aria-hidden="true" />}
        <span className="truncate">{text}</span>
      </span>
    </button>
  );
}
