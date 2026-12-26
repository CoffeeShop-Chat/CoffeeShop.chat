// The "are you a person?" check at sign-up (Cloudflare Turnstile).
//
// Nothing is loaded from Cloudflare until someone presses the last button of
// sign-up, and only on a server that has the check switched on. Most people see
// nothing. When Cloudflare wants a click, its box appears over the page.
//
// Plain DOM and not a React component on purpose: the sign-up page swaps its
// whole tree while an account is being made, and moving the box in the document
// would restart the check.

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** Must match TURNSTILE_ACTION in server/turnstile.ts. */
const ACTION = "signup";
const SCRIPT_TIMEOUT_MS = 20_000;

interface Turnstile {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(widgetId: string): void;
}
declare global {
  interface Window { turnstile?: Turnstile }
}

export type HumanCheckProblem = "cancelled" | "blocked" | "failed";

const MESSAGES: Record<HumanCheckProblem, string> = {
  cancelled: "Sign-up was cancelled.",
  blocked: "The check didn't load. If you use an ad or content blocker, turn it off for this site and try again.",
  failed: "The check didn't work this time. Please try again.",
};

export class HumanCheckError extends Error {
  constructor(public reason: HumanCheckProblem) {
    super(MESSAGES[reason]);
    this.name = "HumanCheckError";
  }
}

/** The site key, or null when there is no check or we couldn't tell. The server decides either way. */
async function fetchSiteKey(): Promise<string | null> {
  try {
    const res = await fetch("/api/signup/check", { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.siteKey === "string" && data.siteKey ? data.siteKey : null;
  } catch {
    return null;
  }
}

let loading: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      window.clearTimeout(timer);
      script.remove();
      loading = null; // the next press tries again
      reject(new HumanCheckError("blocked"));
    };
    const timer = window.setTimeout(fail, SCRIPT_TIMEOUT_MS);
    script.src = SCRIPT_URL;
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      if (!window.turnstile) return fail();
      window.clearTimeout(timer);
      resolve(window.turnstile);
    };
    document.head.appendChild(script);
  });
  return loading;
}

const HIDDEN = "fixed bottom-0 right-0 z-[200]";
const SHOWN = "fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-3";
const CARD = "flex flex-col items-center gap-4 rounded-lg border border-border bg-background px-3 py-6 text-foreground";

function runCheck(turnstile: Turnstile, siteKey: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const layer = document.createElement("div");
    layer.className = HIDDEN;
    layer.setAttribute("data-testid", "human-check");
    const card = document.createElement("div");
    const title = document.createElement("p");
    title.id = "human-check-title";
    title.className = "text-sm";
    title.textContent = "One quick check that you're a person";
    title.hidden = true;
    const box = document.createElement("div");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "min-h-[44px] px-4 text-sm underline";
    cancel.textContent = "Cancel";
    cancel.hidden = true;
    card.append(title, box, cancel);
    layer.append(card);
    document.body.append(layer);

    let widgetId: string | undefined;
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      try {
        if (widgetId !== undefined) turnstile.remove(widgetId);
      } catch { /* already gone */ }
      const shown = !cancel.hidden;
      layer.remove();
      if (shown) previousFocus?.focus?.();
      settle();
    };
    const stop = (reason: HumanCheckProblem) => finish(() => reject(new HumanCheckError(reason)));
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") stop("cancelled");
    };
    const failed = () => {
      stop("failed");
      return true; // handled here; keeps Turnstile's own warning out of the console
    };

    cancel.onclick = () => stop("cancelled");
    try {
      widgetId = turnstile.render(box, {
        sitekey: siteKey,
        action: ACTION,
        theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
        appearance: "interaction-only",
        retry: "never",
        "response-field": false,
        callback: (token: string) => finish(() => resolve(token)),
        "error-callback": failed,
        "timeout-callback": failed,
        "unsupported-callback": failed,
        "before-interactive-callback": () => {
          layer.className = SHOWN;
          layer.setAttribute("role", "dialog");
          layer.setAttribute("aria-modal", "true");
          layer.setAttribute("aria-labelledby", title.id);
          card.className = CARD;
          title.hidden = false;
          cancel.hidden = false;
          document.addEventListener("keydown", onKey);
          cancel.focus();
        },
      });
      if (widgetId === undefined) stop("failed");
    } catch {
      stop("failed");
    }
  });
}

/** A one-use token for the sign-up request, or undefined when this server asks for none. */
export async function getHumanCheckToken(): Promise<string | undefined> {
  const siteKey = await fetchSiteKey();
  if (!siteKey) return undefined;
  return runCheck(await loadTurnstile(), siteKey);
}
