import type { Strings } from "./i18n";
import type { LocatedAnnotation } from "./types";

/** 指摘を、Claude などの AI に貼る修正依頼の文にまとめる。 */
export function buildRequest(file: string, notes: LocatedAnnotation[], s: Strings["request"]): string {
  const items = notes.map((n, i) => {
    const where = n.line === null ? s.notInSource(n.selector) : s.line(n.line, n.tag ?? n.selector);
    const lines = [`${i + 1}. ${where}`];
    if (n.text) lines.push(`   - ${s.current(n.text)}`);
    lines.push(`   - ${s.note}${n.comment.replace(/\n/g, "\n     ")}`);
    return lines.join("\n");
  });
  return [s.intro, "", s.file(file), "", ...items, ""].join("\n");
}
