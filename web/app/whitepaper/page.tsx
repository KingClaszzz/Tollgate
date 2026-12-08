import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { marked } from "marked";

export const metadata: Metadata = { title: "Tollgate whitepaper" };

const repo = process.env.NEXT_PUBLIC_REPO_URL ?? "https://github.com/KingClaszzz/Tollgate";
const slug = (s: string) => s.replace(/<[^>]+>/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// docs/ is ours and traced via outputFileTracingIncludes, so its HTML is trusted.
const md = readFileSync(join(/* turbopackIgnore: true */ process.cwd(), "..", "docs", "WHITEPAPER.md"), "utf8");
const toc: { id: string; text: string }[] = [];
const html = (marked.parse(md, { async: false }) as string)
  .replace(/<h([23])>(.*?)<\/h\1>/g, (_, level, text) => {
    const id = slug(text);
    if (level === "2") toc.push({ id, text: text.replace(/<[^>]+>/g, "") });
    return `<h${level} id="${id}">${text}</h${level}>`;
  })
  .replace(/<table>/g, '<div class="scroll"><table>')
  .replace(/<\/table>/g, "</table></div>");

export default function Whitepaper() {
  return (
    <div className="light">
      <div className="wrap page paper">
        <nav className="toc" aria-label="Contents">
          <p>Contents</p>
          <ol>{toc.map((h) => <li key={h.id}><a href={`#${h.id}`}>{h.text}</a></li>)}</ol>
          <a href={`${repo}/blob/main/docs/WHITEPAPER.md`} className="btn line small">Markdown source</a>
        </nav>
        <article className="prose" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  );
}
