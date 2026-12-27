import { Notice, Plugin, PluginSettingTab, Setting, TFile } from "obsidian";
import { electron } from "./src/electron";
import { registerEmbed } from "./src/embed";
import { HTML_EXTENSIONS } from "./src/frame";
import { GALLERY_VIEW, GalleryView } from "./src/gallery";
import { t } from "./src/lang";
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
      new Notice(t.extensionTaken);
    }
    registerEmbed(this);

    this.addRibbonIcon("layout-grid", t.cmdGallery, () => void this.openGallery());
    this.addCommand({ id: "open-gallery", name: t.cmdGallery, callback: () => void this.openGallery() });
    this.addViewCommand("annotate", t.annotate, (v) => v.toggleMode("annotate"));
    this.addViewCommand("edit", t.edit, (v) => v.toggleMode("edit"));
    this.addViewCommand("undo", t.undo, (v) => void v.undo());
    this.addViewCommand("copy-request", t.cmdCopyRequest, (v) => void v.copyRequest());
    this.addViewCommand("reload", t.reload, (v) => v.reload());
    this.addViewCommand("export-pdf", t.cmdPdf, (v) => void v.exportAs("pdf"));
    this.addViewCommand("export-png", t.cmdPng, (v) => void v.exportAs("png"));
    this.addViewCommand("open-browser", t.openInBrowser, (v) => void v.openInBrowser());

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

  /** Obsidian 1.13 以降は、この定義から画面と設定検索が作られる。 */
  override getSettingDefinitions() {
    const { plugin } = this;
    return [
      {
        name: t.embedHeight,
        desc: t.embedHeightDesc,
        render: (setting: Setting) => {
          setting.addText((text) =>
            text.setValue(String(plugin.data.embedHeight)).onChange((value) => {
              const height = Number(value);
              if (!(height >= 100)) return;
              plugin.data.embedHeight = height;
              void plugin.save();
            }),
          );
        },
      },
      {
        name: t.excluded,
        desc: t.excludedDesc,
        render: (setting: Setting) => {
          setting.addTextArea((area) =>
            area.setValue(plugin.data.excluded.join("\n")).onChange((value) => {
              plugin.data.excluded = value
                .split("\n")
                .map((s) => s.trim().replace(/^\/|\/$/g, ""))
                .filter(Boolean);
              void plugin.save();
            }),
          );
        },
      },
      {
        name: t.backups,
        desc: t.backupsDesc,
        render: (setting: Setting) => {
          setting.addButton((b) =>
            b.setButtonText(t.openFolder).onClick(async () => {
              const error = await electron().shell.openPath(plugin.store.backupDir);
              if (error) new Notice(t.noBackups);
            }),
          );
        },
      },
    ];
  }

  /** Obsidian 1.12 以前で使われる。 */
  override display() {
    this.containerEl.empty();
    for (const { name, desc, render } of this.getSettingDefinitions()) {
      render(new Setting(this.containerEl).setName(name).setDesc(desc));
    }
  }
}
