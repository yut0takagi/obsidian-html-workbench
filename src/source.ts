import { parse, type DefaultTreeAdapterTypes as T } from "parse5";
import type { NodePath } from "./types";

const RAW_TEXT = new Set(["script", "style", "textarea", "title", "noscript", "iframe", "xmp", "noembed", "noframes"]);
const BOM = "\uFEFF";

/** UTF-8 として読む。BOM は残し、UTF-8 でなければ null。 */
export function decodeHtml(data: ArrayBuffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return null;
  }
}

const isElement = (n: T.Node): n is T.Element => "tagName" in n;
const isText = (n: T.Node): n is T.TextNode => n.nodeName === "#text";

/** 位置は BOM を除いた文字列で数えるので、ずれ（shift）も返す。 */
function find(html: string, path: NodePath): { el: T.Element; shift: number } | null {
  const shift = html.startsWith(BOM) ? 1 : 0;
  let node: T.Document | T.Element = parse(html.slice(shift), { sourceCodeLocationInfo: true });
  for (const [tag, index] of path) {
    const next: T.Element | undefined = node.childNodes.filter(isElement)[index];
    if (!next || next.tagName.toLowerCase() !== tag) return null;
    node = next;
  }
  return isElement(node) ? { el: node, shift } : null;
}

const escapeText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;");

/** 指定した文字だけを差し替える。元の HTML と表示が一致しない箇所は変えない。 */
export function replaceText(
  html: string,
  path: NodePath,
  textIndex: number,
  before: string,
  after: string,
): { ok: true; html: string } | { ok: false } {
  const found = find(html, path);
  if (!found || RAW_TEXT.has(found.el.tagName)) return { ok: false };
  const text = found.el.childNodes.filter(isText)[textIndex];
  const loc = text?.sourceCodeLocation;
  if (!text || !loc || text.value !== before) return { ok: false };
  const start = loc.startOffset + found.shift;
  const end = loc.endOffset + found.shift;
  let next = escapeText(after);
  if (html.slice(start, end).includes("\r\n")) next = next.replace(/\n/g, "\r\n");
  return { ok: true, html: html.slice(0, start) + next + html.slice(end) };
}

export const squash = (s: string) => s.replace(/\s+/g, " ").trim();

function textOf(node: T.ChildNode): string {
  if (isText(node)) return node.value;
  return isElement(node) ? node.childNodes.map(textOf).join("") : "";
}

/** 要素の行番号と開始タグ。表示の文字が元の HTML と違うときは null。 */
export function locate(html: string, path: NodePath, shownText: string): { line: number; tag: string } | null {
  const found = find(html, path);
  const loc = found?.el.sourceCodeLocation;
  if (!found || !loc || !squash(textOf(found.el)).startsWith(shownText)) return null;
  const open = loc.startTag ?? loc;
  const tag = squash(html.slice(open.startOffset + found.shift, open.endOffset + found.shift));
  return { line: loc.startLine, tag: tag.length > 160 ? tag.slice(0, 160) + "…" : tag };
}
