import type { Request, Response, NextFunction } from "express";

/**
 * Which build of the web page the server is serving: the path of the built
 * page's main script (`/assets/index-<hash>.js`), which changes with every
 * build. Sent on every API reply as `X-App-Build`, so a page that has been open
 * since before a deploy can tell it is out of date (client/src/lib/appBuild.ts).
 * The admin pages reload when it differs: an old admin page cannot finish the
 * sign-in of a newer server (found 2026-12-10). Unknown in development.
 */

let currentBuild: string | null = null;

export function buildIdFromIndexHtml(html: string): string | null {
  const match = html.match(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/);
  return match ? match[1] : null;
}

export function setAppBuild(build: string | null): void {
  currentBuild = build;
}

export function appBuildHeader(req: Request, res: Response, next: NextFunction) {
  if (currentBuild && req.path.startsWith("/api")) res.setHeader("X-App-Build", currentBuild);
  next();
}
