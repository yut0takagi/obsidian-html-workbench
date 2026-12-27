import { Component, setIcon, type App, type TFile } from "obsidian";
import type HtmlWorkbenchPlugin from "../main";
import { HTML_EXTENSIONS, HtmlFrame, isNewTab } from "./frame";
import { t } from "./lang";

interface EmbedContext {
  containerEl: HTMLElement;
}
interface EmbedRegistry {
  registerExtensions(ext: string[], create: (ctx: EmbedContext, file: TFile) => Component): void;
  unregisterExtensions(ext: string[]): void;
}

/** ノートの ![[x.html]] を、ページの表示に置き換える。幅と高さは ![[x.html|600x400]] で指定できる。 */
class HtmlEmbed extends Component {
  private frame: HtmlFrame | null = null;

  constructor(
    private plugin: HtmlWorkbenchPlugin,
    private containerEl: HTMLElement,
    private file: TFile,
  ) {
    super();
  }

  /** Obsidian が埋め込みを描くときに呼ぶ。 */
  loadFile() {
    const { app } = this.plugin;
    const el = this.containerEl;
    el.empty();
    el.addClass("html-workbench-embed");
    const width = Number(el.getAttribute("width"));
    if (width) el.style.width = `${width}px`;

    const head = el.createDiv("html-workbench-embed-head");
    head.createSpan({ text: this.file.basename });
    const open = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t.open } });
    setIcon(open, "maximize-2");
    open.addEventListener("click", (e) => {
      e.stopPropagation();
      void app.workspace.getLeaf(isNewTab(e) ? "tab" : false).openFile(this.file);
    });

    const body = el.createDiv("html-workbench-embed-body");
    body.style.height = `${Number(el.getAttribute("height")) || this.plugin.data.embedHeight}px`;
    // クリックするまではノートのスクロールを妨げない。
    const cover = body.createDiv({ cls: "html-workbench-cover", attr: { "aria-label": t.clickToInteract } });
    cover.addEventListener("click", (e) => {
      e.stopPropagation();
      cover.hide();
    });
    el.addEventListener("mouseleave", () => cover.show());

    // 長いノートで一度に何枚も読み込まないよう、見えてから作る。
    const observer = new IntersectionObserver((entries) => {
      if (this.frame || !entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      this.frame = this.addChild(new HtmlFrame(app, body, this.file, { partition: "persist:html-workbench-embed" }));
    });
    observer.observe(body);
    this.register(() => observer.disconnect());
  }
}

/** 埋め込みの登録口は公開 API にないので、無ければ何もしない。 */
export function registerEmbed(plugin: HtmlWorkbenchPlugin) {
  const registry = (plugin.app as App & { embedRegistry?: EmbedRegistry }).embedRegistry;
  if (!registry?.registerExtensions) return;
  try {
    registry.registerExtensions(HTML_EXTENSIONS, (ctx, file) => new HtmlEmbed(plugin, ctx.containerEl, file));
    plugin.register(() => registry.unregisterExtensions(HTML_EXTENSIONS));
  } catch (e) {
    console.error("html-workbench: could not register embeds", e);
  }
}
