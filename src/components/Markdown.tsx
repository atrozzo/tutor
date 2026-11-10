"use client";

import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";

/**
 * remark-math treats `$$...$$` as display maths only when the `$$` fences are on
 * their own lines; a whole line like `$$E = mc^2$$` (which models often write)
 * would render as small inline maths. Put such lines into the block form.
 */
export function normaliseDisplayMath(text: string): string {
  return text.replace(/^[ \t]*\$\$([^\n$][^\n]*?)\$\$[ \t]*$/gm, (_m, body: string) => `$$\n${body.trim()}\n$$`);
}

/**
 * Renders the tutor's Markdown: GitHub tables and lists, and LaTeX maths
 * ($...$ inline, $$...$$ display) with KaTeX. Raw HTML is never rendered and
 * link URLs are sanitised by react-markdown's default URL transform.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="chat-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: "ignore" }]]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="overflow-x-auto">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {normaliseDisplayMath(text)}
      </ReactMarkdown>
    </div>
  );
});
