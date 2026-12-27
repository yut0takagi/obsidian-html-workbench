import { debounce, ItemView, setIcon, type TFile, type WorkspaceLeaf } from "obsidian";
import type HtmlWorkbenchPlugin from "../main";
import { capture, vaultBase, type WebviewTag } from "./electron";
import { HTML_EXTENSIONS, isNewTab } from "./frame";
import { t } from "./lang";
import { fileUrl } from "./paths";
import { excerpt, isExcluded, matches } from "./search";
import { squash } from "./source";

export const GALLERY_VIEW = "html-workbench-gallery";

const THUMB_TIMEOUT_MS = 15_000;
const SETTLE_MS = 600;

interface Entry {
  mtime: number;
  title: string;
  text: string;
}
interface Card {
  file: TFile;
  el: HTMLElement;
  img: HTMLElement;
  titleEl: HTMLElement;
  excerptEl: HTMLElement;
}

export class GalleryView extends ItemView {
  private index = new Map<string, Entry>();
  private cards: Card[] = [];
  private query = "";
  private sort: "mtime" | "path" = "mtime";
  private grid!: HTMLElement;
  private countEl!: HTMLElement;
  private wanted: Card[] = [];
  private working = false;
  private observer!: IntersectionObserver;
  private closed = false;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: HtmlWorkbenchPlugin,
  ) {
    super(leaf);
  }

  getViewType() {
    return GALLERY_VIEW;
  }
  getDisplayText() {
    return t.gallery;
  }
  override getIcon() {
    return "layout-grid";
  }

  override async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("html-workbench-gallery");
    const bar = this.contentEl.createDiv("html-workbench-gallery-bar");
    const search = bar.createEl("input", { type: "search", placeholder: t.searchPlaceholder });
    search.addEventListener("input", () => {
      this.query = search.value;
      this.filter();
    });
    const sort = bar.createEl("select", { cls: "dropdown" });
    sort.createEl("option", { value: "mtime", text: t.newest });
    sort.createEl("option", { value: "path", text: t.byFolder });
    sort.addEventListener("change", () => {
      this.sort = sort.value as "mtime" | "path";
      this.rebuild();
    });
    this.countEl = bar.createSpan("html-workbench-count");
    this.grid = this.contentEl.createDiv("html-workbench-grid");

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const card = this.cards.find((c) => c.el === e.target);
          if (!card) continue;
          this.wanted = this.wanted.filter((c) => c !== card);
          if (e.isIntersecting) this.wanted.push(card);
        }
        void this.work();
      },
      { root: this.contentEl, rootMargin: "300px" },
    );

    const refresh = debounce(() => this.rebuild(), 500, true);
    const onChange = (f: { path: string }, old?: string) => {
      if (HTML_EXTENSIONS.some((e) => f.path.endsWith(`.${e}`) || old?.endsWith(`.${e}`))) refresh();
    };
    for (const name of ["create", "modify", "delete"] as const) {
      this.registerEvent(this.app.vault.on(name as "modify", (f) => onChange(f)));
    }
    this.registerEvent(this.app.vault.on("rename", (f, old) => onChange(f, old)));
    this.rebuild();
  }

  override async onClose() {
    this.closed = true;
    this.observer.disconnect();
    this.contentEl.empty();
  }

  override onResize() {
    void this.work();
  }

  private rebuild() {
    const files = this.app.vault
      .getFiles()
      .filter((f) => HTML_EXTENSIONS.includes(f.extension) && !isExcluded(f.path, this.plugin.data.excluded))
      .sort((a, b) => (this.sort === "mtime" ? b.stat.mtime - a.stat.mtime : a.path.localeCompare(b.path, "ja")));
    this.observer.disconnect();
    this.wanted = [];
    this.grid.empty();
    this.cards = files.map((file) => this.addCard(file));
    this.filter();
    for (const c of this.cards) this.observer.observe(c.el);
    void this.buildIndex();
  }

  private addCard(file: TFile): Card {
    const el = this.grid.createDiv({ cls: "html-workbench-card", attr: { tabindex: "0", role: "link" } });
    const img = el.createDiv("html-workbench-thumb");
    setIcon(img, "globe");
    const titleEl = el.createDiv({ cls: "html-workbench-card-title", text: file.basename });
    el.createDiv({ cls: "html-workbench-card-path", text: file.path });
    const excerptEl = el.createDiv("html-workbench-card-excerpt");
    const open = (newTab: boolean) => void this.app.workspace.getLeaf(newTab ? "tab" : false).openFile(file);
    el.addEventListener("click", (e) => open(isNewTab(e)));
    el.addEventListener("auxclick", (e) => e.button === 1 && open(true));
    el.addEventListener("keydown", (e) => e.key === "Enter" && open(e.metaKey || e.ctrlKey));
    return { file, el, img, titleEl, excerptEl };
  }

  private filter() {
    let shown = 0;
    for (const c of this.cards) {
      const entry = this.index.get(c.file.path);
      const hit = matches(`${c.file.path}\n${entry?.title ?? ""}\n${entry?.text ?? ""}`, this.query);
      c.el.toggle(hit);
      if (hit) shown++;
      c.titleEl.setText(entry?.title || c.file.basename);
      c.excerptEl.setText(entry && this.query.trim() ? excerpt(entry.text, this.query, 90) : "");
    }
    this.countEl.setText(t.count(shown));
  }

  /** タイトルと本文を読む。DOMParser はスクリプトを動かさず、画像も取りに行かない。 */
  private async buildIndex() {
    const cards = this.cards;
    let changed = false;
    for (const { file } of cards) {
      if (this.closed || cards !== this.cards) return;
      if (this.index.get(file.path)?.mtime === file.stat.mtime) continue;
      try {
        const doc = new DOMParser().parseFromString(await this.app.vault.cachedRead(file), "text/html");
        doc.querySelectorAll("script,style,noscript,template").forEach((e) => e.remove());
        this.index.set(file.path, {
          mtime: file.stat.mtime,
          title: squash(doc.title),
          text: squash(doc.body?.textContent ?? ""),
        });
        changed = true;
      } catch (e) {
        console.error(`html-workbench: could not read ${file.path}`, e);
      }
    }
    if (changed) this.filter();
  }

  /** 見えているカードから順に、1 枚ずつサムネイルを作る。 */
  private async work() {
    if (this.working) return;
    this.working = true;
    try {
      let card: Card | undefined;
      while (!this.closed && this.contentEl.isShown() && (card = this.wanted.shift())) {
        const { path, stat } = card.file;
        try {
          let jpeg = await this.plugin.store.readThumb(path, stat.mtime);
          if (!jpeg) {
            jpeg = await this.shoot(card.file);
            if (jpeg) await this.plugin.store.writeThumb(path, stat.mtime, jpeg);
          }
          if (!jpeg) continue;
          const url = URL.createObjectURL(new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }));
          const image = createEl("img", { attr: { alt: "" } });
          image.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
          image.src = url;
          card.img.replaceChildren(image);
        } catch (e) {
          console.error(`html-workbench: could not make a thumbnail of ${path}`, e);
        }
      }
    } finally {
      this.working = false;
    }
  }

  private async shoot(file: TFile): Promise<Uint8Array | null> {
    const webview = this.contentEl.doc.createElement("webview") as WebviewTag;
    webview.partition = "html-workbench-thumbs";
    webview.addClass("html-workbench-shooter");
    let timer = 0;
    const timeout = new Promise<null>((r) => (timer = window.setTimeout(() => r(null), THUMB_TIMEOUT_MS)));
    const shot = async () => {
      await new Promise<void>((r) => {
        webview.addEventListener("dom-ready", () => webview.setAudioMuted(true), { once: true });
        webview.addEventListener("did-stop-loading", () => r(), { once: true });
        this.contentEl.append(webview);
        webview.src = fileUrl(vaultBase(this.app), file.path);
      });
      await sleep(SETTLE_MS);
      return capture(webview, { format: "jpeg", width: 560 });
    };
    try {
      return await Promise.race([shot(), timeout]);
    } finally {
      window.clearTimeout(timer);
      webview.remove();
    }
  }
}
