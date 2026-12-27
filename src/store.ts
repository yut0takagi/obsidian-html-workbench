import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { App } from "obsidian";
import { electron } from "./electron";

const KEEP_BACKUPS = 10;
const key = (path: string) => createHash("sha1").update(path).digest("hex").slice(0, 16);

/** 控えとサムネイルの置き場所。vault を汚さないよう、Obsidian のアプリ側のフォルダに置く。 */
export class Store {
  readonly root: string;

  constructor(app: App) {
    const { appId } = app as App & { appId?: string };
    this.root = join(electron().remote.app.getPath("userData"), "html-workbench", appId ?? "vault");
  }

  get backupDir() {
    return join(this.root, "backups");
  }

  /** 書き換える前の中身を控える。1 ファイルにつき新しい 10 件を残す。 */
  async backup(path: string, data: ArrayBuffer) {
    const name = path.split("/").pop() ?? "file.html";
    const dir = join(this.backupDir, `${name}-${key(path)}`);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.html`), new Uint8Array(data));
    const old = (await readdir(dir)).filter((f) => f.endsWith(".html")).sort().slice(0, -KEEP_BACKUPS);
    await Promise.all(old.map((f) => rm(join(dir, f))));
  }

  async readThumb(path: string, mtime: number): Promise<Uint8Array | null> {
    try {
      return await readFile(join(this.root, "thumbs", `${key(path)}-${mtime}.jpg`));
    } catch {
      return null;
    }
  }

  async writeThumb(path: string, mtime: number, jpeg: Uint8Array) {
    const dir = join(this.root, "thumbs");
    await mkdir(dir, { recursive: true });
    const stale = (await readdir(dir)).filter((f) => f.startsWith(key(path) + "-"));
    await Promise.all(stale.map((f) => rm(join(dir, f))));
    await writeFile(join(dir, `${key(path)}-${mtime}.jpg`), jpeg);
  }
}
