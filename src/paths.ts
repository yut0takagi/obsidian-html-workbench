const slashes = (p: string) => p.replace(/\\/g, "/").replace(/\/$/, "");

export function fileUrl(base: string, vaultPath: string): string {
  const full = `${slashes(base)}/${vaultPath}`.replace(/^\/+/, "");
  const encoded = full.split("/").map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s)));
  return "file:///" + encoded.join("/");
}

/** file:// の URL を vault 内のパスに直す。vault の外なら null。 */
export function vaultPathFromUrl(base: string, url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "file:") return null;
    let path = decodeURIComponent(u.pathname).normalize("NFC");
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    const root = (slashes(base) + "/").normalize("NFC");
    return path.startsWith(root) ? path.slice(root.length) : null;
  } catch {
    return null;
  }
}

/** 同じフォルダに、まだ使われていない名前を作る。 */
export function freePath(source: string, ext: string, exists: (path: string) => boolean): string {
  const stem = source.replace(/\.[^./]+$/, "");
  let path = `${stem}.${ext}`;
  for (let n = 1; exists(path); n++) path = `${stem} ${n}.${ext}`;
  return path;
}

/** ページ内のリンクから OS に渡してよい URL。obsidian:// はノートを開くものだけ。 */
export const isOpenableUrl = (url: string) => /^(https?:|mailto:|obsidian:\/\/open(\?|$))/i.test(url);
