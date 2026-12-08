import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Snippet = { file: string; line: number; html: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const TOKEN = /(\/\/.*|\/\*.*?\*\/)|("[^"]*")|\b(function|returns?|if|else|revert|emit|external|internal|private|view|pure|calldata|memory|storage|const|let|await|async|new|throw|for|import)\b|\b(uint\d*|bytes\d*|address|bool|string)\b|(?<=revert )([A-Z]\w+)/g;
const KIND = ["c-c", "c-s", "c-k", "c-t", "c-e"];

/** Escape first, then wrap tokens; the source is ours, the output goes into innerHTML. */
const highlight = (line: string) =>
  esc(line).replace(TOKEN, (m, ...groups) => `<span class="${KIND[groups.findIndex((g) => g !== undefined)]}">${m}</span>`);

/**
 * The function that starts on the first line containing `start`, with the comment block above it,
 * cut from the real file so the page cannot drift from the code.
 */
export function snippet(file: string, start: string): Snippet {
  // Files are traced via outputFileTracingIncludes; the ignore stops Turbopack tracing the whole repo.
  const lines = readFileSync(join(/* turbopackIgnore: true */ process.cwd(), "..", file), "utf8").split(/\r?\n/);
  const at = lines.findIndex((l) => l.includes(start));
  if (at < 0) throw new Error(`"${start}" not found in ${file}`);
  const indent = lines[at].match(/^\s*/)![0];
  let from = at;
  while (from > 0 && /^\s*(\/\/|\*|\/\*\*)/.test(lines[from - 1])) from--;
  let to = at;
  while (to < lines.length - 1 && lines[to] !== `${indent}}`) to++;
  const body = lines.slice(from, to + 1).map((l) => `<span class="l">${highlight(l.slice(indent.length)) || " "}</span>`);
  return { file, line: from + 1, html: body.join("") };
}
