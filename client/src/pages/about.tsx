import { MktPage } from '@/components/marketing/MktPage';

const principles: Array<{ n: string; title: string; body: string }> = [
  {
    n: '01',
    title: 'Anonymous by default',
    body: 'Auto-generated handle, no email required, no phone. Link one later if you want to come back from another device.',
  },
  {
    n: '02',
    title: 'Locally rooted',
    body: 'Match with people near you, or go global. Either way it is coarse cells — never your precise coordinates.',
  },
  {
    n: '03',
    title: 'Short notes',
    body: 'Treat it like a postcard, not a feed. Say the thing, talk to whoever is at the next table, and move on.',
  },
];

const wontDo: string[] = [
  'Sell ads against your posts.',
  'Sell your data to advertisers.',
  'Decide what you see with a feed algorithm.',
  'Ask for your real name.',
];

export default function About() {
  return (
    <MktPage eyebrow="about · /about" title={<>A small place<br />for short notes.</>}>
      <p className="max-w-[680px] text-[15px] leading-relaxed text-muted-foreground">
        Coffeeshop began as a question:{' '}
        <span className="font-display text-lg text-foreground">
          what if a social app behaved like an actual café?
        </span>{' '}
        You sit down, you don&apos;t have to introduce yourself, you talk to whoever is at
        the next table, and you leave when you like.
      </p>
      <p className="mt-4 max-w-[680px] text-[15px] leading-relaxed text-muted-foreground">
        You stay anonymous, but your words do not vanish: chats and posts are stored so the
        people you wrote to can read them, and they stay until you delete them or your account.
      </p>

      <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {principles.map((p) => (
          <div key={p.n} className="rounded-2xl border border-border bg-card p-5">
            <div className="mb-2 font-mono text-[10.5px] uppercase tracking-cap text-crema-text">
              §{p.n}
            </div>
            <div className="mb-1.5 font-display text-xl font-medium leading-tight text-foreground">
              {p.title}
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">{p.body}</p>
          </div>
        ))}
      </div>

      <h2 className="mb-3 mt-12 font-display text-2xl font-medium leading-tight text-foreground md:text-3xl">
        Why we built it.
      </h2>
      <p className="max-w-[680px] text-[15px] leading-relaxed text-muted-foreground">
        Built by a small team who wanted a calmer corner of the internet — somewhere you
        can say something to whoever&apos;s nearby without performing for a feed or
        polishing a profile.
      </p>

      <h2 className="mb-4 mt-12 font-display text-2xl font-medium leading-tight text-foreground md:text-3xl">
        What we won&apos;t do.
      </h2>
      <ul className="max-w-[600px]">
        {wontDo.map((t, i) => (
          <li
            key={t}
            className="flex items-baseline gap-3 border-b border-border py-2.5 text-[15px] text-muted-foreground"
          >
            <span className="font-mono text-[11px] tracking-cap text-crema-text">
              {String(i + 1).padStart(2, '0')}
            </span>
            <span>{t}</span>
          </li>
        ))}
      </ul>
    </MktPage>
  );
}
