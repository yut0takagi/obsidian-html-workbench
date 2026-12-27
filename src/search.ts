const fold = (s: string) => s.normalize("NFKC").toLowerCase();
const words = (query: string) => fold(query).split(/\s+/).filter(Boolean);

export function matches(text: string, query: string): boolean {
  const t = fold(text);
  return words(query).every((w) => t.includes(w));
}

/** 最初に当たった語の前後を切り出す。 */
export function excerpt(text: string, query: string, length: number): string {
  const word = words(query)[0];
  const hit = word ? Math.max(0, fold(text).indexOf(word)) : 0;
  const start = Math.max(0, hit - Math.floor(length / 3));
  const end = start + length;
  return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

/** フォルダ名だけなら階層を問わず、パスならその下だけを除く。 */
export function isExcluded(path: string, folders: string[]): boolean {
  return folders.some((f) => (f.includes("/") ? path.startsWith(f + "/") : `/${path}`.includes(`/${f}/`)));
}
