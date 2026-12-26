/** The policy's tables hold most of its content; until 2026-12-26 the web page showed them as raw "| … |" text. */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { expect, it } from "vitest";

it("the privacy page renders the policy's tables as tables", () => {
  expect(readFileSync("client/src/pages/privacy.tsx", "utf8")).toContain("remarkPlugins={[remarkGfm]}");
  const policy = readFileSync("client/public/PRIVACY.md", "utf8");
  const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, policy));
  expect(html.match(/<table>/g)).toHaveLength(3);
  expect(html).not.toMatch(/\|\s*-{3}/);
});
