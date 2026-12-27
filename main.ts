import { Notice, Plugin, PluginSettingTab, Setting, TFile } from "obsidian";
import { electron } from "./src/electron";
import { registerEmbed } from "./src/embed";
import { HTML_EXTENSIONS } from "./src/frame";
import { GALLERY_VIEW, GalleryView } from "./src/gallery";
import { Store } from "./src/store";
import type { Annotation } from "./src/types";
import { HTML_VIEW, HtmlView } from "./src/view";

interface PluginData {
  zoom: number;
  embedHeight: number;
  /** 一覧から除くフォルダ */
  excluded: string[];
  /** ファイルのパスごとの指摘 */
  annotations: Record<string, Annotation[]>;
}

const DEFAULTS: PluginData = { zoom: 1, embedHeight: 480, excluded: ["node_modules"], annotations: {} };

export default class HtmlWorkbenchPlugin extends Plugin {
  data!: PluginData;
  store!: Store;

  override async onload() {
    this.data = { ...DEFAULTS, annotations: {}, ...((await this.loadData()) as Partial<PluginData> | null) };
    this.store = new Store(this.app);

    this.registerView(HTML_VIEW, (leaf) => new HtmlView(leaf, this));
    this.registerView(GALLERY_VIEW, (leaf) => new GalleryView(leaf, this));
    try {
      this.registerExtensions(HTML_EXTENSIONS, HTML_VIEW);
    } catch {
      new Notice("HTML Workbench: ほかのプラグインが .html を扱っているため、開けません");
    }
    registerEmbed(this);

    this.addRibbonIcon("layout-grid", "HTML の一覧を開く", () => void this.openGallery());
    this.addCommand({ id: "open-gallery", name: "HTML の一覧を開く", callback: () => void this.openGallery() });
    this.addViewCommand("annotate", "指摘する", (v) => v.toggleMode("annotate"));
    this.addViewCommand("edit", "文字を直す", (v) => v.toggleMode("edit"));
    this.addViewCommand("undo", "直した文字を元に戻す", (v) => void v.undo());
    this.addViewCommand("copy-request", "Claude への依頼文をコピー", (v) => void v.copyRequest());
    this.addViewCommand("reload", "読み直す", (v) => v.reload());
    this.addViewCommand("export-pdf", "PDF に書き出す", (v) => void v.exportAs("pdf"));
    this.addViewCommand("export-png", "PNG に書き出す", (v) => void v.exportAs("png"));
    this.addViewCommand("open-browser", "ブラウザで開く", (v) => void v.openInBrowser());

    // 指摘はパスで覚えているので、ファイルの移動・削除に合わせる。
    this.registerEvent(
      this.app.vault.on("rename", (file, old) => {
        const notes = this.data.annotations[old];
        if (!(file instanceof TFile) || !notes) return;
        delete this.data.annotations[old];
        void this.setAnnotations(file.path, notes);
      }),
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (this.data.annotations[file.path]) void this.setAnnotations(file.path, []);
      }),
    );

    this.addSettingTab(new SettingsTab(this));
  }

  private addViewCommand(id: string, name: string, run: (view: HtmlView) => void) {
    this.addCommand({
      id,
      name,
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(HtmlView);
        if (!view?.file) return false;
        if (!checking) run(view);
        return true;
      },
    });
  }

  async openGallery() {
    const { workspace } = this.app;
    const leaf = workspace.getLeavesOfType(GALLERY_VIEW)[0] ?? workspace.getLeaf("tab");
    await leaf.setViewState({ type: GALLERY_VIEW, active: true });
    await workspace.revealLeaf(leaf);
  }

  async setAnnotations(path: string, notes: Annotation[]) {
    if (notes.length) this.data.annotations[path] = notes;
    else delete this.data.annotations[path];
    await this.save();
  }

  save() {
    return this.saveData(this.data);
  }
}

class SettingsTab extends PluginSettingTab {
  constructor(private plugin: HtmlWorkbenchPlugin) {
    super(plugin.app, plugin);
  }

  override display() {
    const { containerEl, plugin } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("埋め込みの高さ")
      .setDesc("![[x.html]] の高さ（px）。![[x.html|600x400]] と書けば、その場で指定できます。")
      .addText((t) =>
        t.setValue(String(plugin.data.embedHeight)).onChange((value) => {
          const height = Number(value);
          if (!(height >= 100)) return;
          plugin.data.embedHeight = height;
          void plugin.save();
        }),
      );
    new Setting(containerEl)
      .setName("一覧から除くフォルダ")
      .setDesc("1 行に 1 つ。「node_modules」のような名前だけか、「記録/アーカイブ」のようなパスで書きます。")
      .addTextArea((t) =>
        t.setValue(plugin.data.excluded.join("\n")).onChange((value) => {
          plugin.data.excluded = value
            .split("\n")
            .map((s) => s.trim().replace(/^\/|\/$/g, ""))
            .filter(Boolean);
          void plugin.save();
        }),
      );
    new Setting(containerEl)
      .setName("書き換える前の控え")
      .setDesc("「文字を直す」で保存するたびに、直前の HTML を控えます。1 ファイルにつき新しい 10 件を残します。")
      .addButton((b) =>
        b.setButtonText("フォルダを開く").onClick(async () => {
          const error = await electron().shell.openPath(plugin.store.backupDir);
          if (error) new Notice("控えはまだありません");
        }),
      );
  }
}
