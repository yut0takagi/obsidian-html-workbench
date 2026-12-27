import { Component, Keymap, TFile, type App } from "obsidian";
import { electron, vaultBase, type WebviewTag } from "./electron";
import { GUEST_SCRIPT, type GuestApi } from "./guest";
import { fileUrl, isOpenableUrl, vaultPathFromUrl } from "./paths";
import type { GuestEvent } from "./types";

export const HTML_EXTENSIONS = ["html", "htm"];
const RELOAD_DELAY_MS = 300;

interface FrameOptions {
  partition: string;
  onReady?(): void;
  onEvent?(event: GuestEvent): void | Promise<void>;
  /** 自分で保存した直後など、読み直さなくてよいときに false を返す */
  shouldReload?(): boolean;
}

/** vault の HTML を 1 つ表示する webview。リンクの行き先と、ファイル変更時の読み直しを受け持つ。 */
export class HtmlFrame extends Component {
  readonly webview: WebviewTag;
  private ready = false;
  private generation = 0;
  private scroll: [number, number] | null = null;
  private timer = 0;

  constructor(
    private app: App,
    host: HTMLElement,
    readonly file: TFile,
    private options: FrameOptions,
  ) {
    super();
    this.webview = host.doc.createElement("webview") as WebviewTag;
    // partition は、つなぐ前に決めておかないと効かない。
    this.webview.partition = options.partition;
    this.webview.addClass("html-workbench-webview");
    this.webview.addEventListener("dom-ready", () => void this.onDomReady());
    this.webview.addEventListener("did-navigate", (e) => this.onNavigate((e as unknown as { url: string }).url));
    host.append(this.webview);
    this.webview.src = this.url;
  }

  private get url() {
    return fileUrl(vaultBase(this.app), this.file.path);
  }

  override onload() {
    this.registerEvent(this.app.vault.on("modify", (f) => void this.onModify(f.path)));
    this.registerEvent(this.app.vault.on("create", (f) => void this.onModify(f.path)));
  }

  override onunload() {
    this.generation++;
    window.clearTimeout(this.timer);
    this.webview.remove();
  }

  /** ページ内の関数を呼ぶ。読み込みの途中なら何もしない。 */
  async call<K extends keyof GuestApi>(
    name: K,
    ...args: Parameters<GuestApi[K]>
  ): Promise<Awaited<ReturnType<GuestApi[K]>> | undefined> {
    if (!this.ready) return undefined;
    const list = args.map((a) => JSON.stringify(a)).join(",");
    try {
      return await this.webview.executeJavaScript<Awaited<ReturnType<GuestApi[K]>>>(`window.__hwb.${name}(${list})`);
    } catch {
      return undefined;
    }
  }

  async reload() {
    if (!this.ready) return;
    try {
      this.scroll = await this.webview.executeJavaScript("[scrollX, scrollY]");
    } catch {
      this.scroll = null;
    }
    this.ready = false;
    this.webview.reloadIgnoringCache();
  }

  private async onDomReady() {
    const generation = ++this.generation;
    try {
      await this.webview.executeJavaScript(GUEST_SCRIPT + ";0");
    } catch (e) {
      console.error("html-workbench: could not prepare the page", e);
      return;
    }
    if (generation !== this.generation) return;
    this.ready = true;
    if (this.scroll) {
      void this.webview.executeJavaScript(`scrollTo(${this.scroll.join(",")})`);
      this.scroll = null;
    }
    this.options.onReady?.();
    while (generation === this.generation) {
      const event = await this.call("next");
      if (!event || generation !== this.generation) return;
      if (event.type === "link") this.openUrl(event.url, event.newTab);
      else await this.options.onEvent?.(event);
    }
  }

  /** ページのスクリプトによる移動は止められないので、着いた先を Obsidian 側で開き直す。 */
  private onNavigate(url: string) {
    const path = vaultPathFromUrl(vaultBase(this.app), url);
    if (path === this.file.path.normalize("NFC")) return;
    this.openUrl(url, false);
    this.webview.src = this.url;
  }

  private openUrl(url: string, newTab: boolean) {
    const path = vaultPathFromUrl(vaultBase(this.app), url);
    const target = path === null ? null : this.app.vault.getAbstractFileByPath(path);
    if (target instanceof TFile) void this.app.workspace.getLeaf(newTab ? "tab" : false).openFile(target);
    else if (isOpenableUrl(url)) void electron().shell.openExternal(url);
  }

  private async onModify(path: string) {
    if (path !== this.file.path) {
      if (!/\.(css|m?js|json|svg|png|jpe?g|gif|webp|avif|html?)$/i.test(path)) return;
      const base = vaultBase(this.app);
      const uses = (await this.call("uses")) ?? [];
      if (!uses.some((url) => vaultPathFromUrl(base, url) === path.normalize("NFC"))) return;
    }
    this.scheduleReload();
  }

  private scheduleReload() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.reloadWhenIdle(), RELOAD_DELAY_MS);
  }

  private async reloadWhenIdle() {
    if (this.options.shouldReload?.() === false) return;
    // 文字を打っている最中は待つ。
    if (await this.call("isEditing")) this.scheduleReload();
    else await this.reload();
  }
}

export const isNewTab = (e: MouseEvent) => !!Keymap.isModEvent(e);
