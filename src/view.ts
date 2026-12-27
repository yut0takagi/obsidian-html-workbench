import { FileView, Menu, Notice, setIcon, TFile, type WorkspaceLeaf } from "obsidian";
import type HtmlWorkbenchPlugin from "../main";
import { capture, electron, vaultBase } from "./electron";
import { HTML_EXTENSIONS, HtmlFrame } from "./frame";
import { t } from "./lang";
import { freePath } from "./paths";
import { buildRequest } from "./request";
import { decodeHtml, locate, replaceText } from "./source";
import type { Annotation, GuestEvent, Mode } from "./types";

export const HTML_VIEW = "html-workbench-view";

const MODE_HINT: Record<Mode, string> = {
  none: "",
  annotate: t.annotateHint,
  edit: t.editHint,
};

export class HtmlView extends FileView {
  private frame: HtmlFrame | null = null;
  private mode: Mode = "none";
  private draft: Omit<Annotation, "id" | "comment"> | null = null;
  private draftText = "";
  private undoStack: { before: string; after: string }[] = [];
  private savedMtime = 0;
  private buttons = new Map<string, HTMLElement>();
  private hintEl!: HTMLElement;
  private frameHost!: HTMLElement;
  private panelEl!: HTMLElement;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: HtmlWorkbenchPlugin,
  ) {
    super(leaf);
    this.navigation = true;
  }

  getViewType() {
    return HTML_VIEW;
  }
  override getIcon() {
    return "globe";
  }
  override getDisplayText() {
    return this.file?.basename ?? "HTML";
  }
  override canAcceptExtension(extension: string) {
    return HTML_EXTENSIONS.includes(extension);
  }

  override async onLoadFile(file: TFile) {
    await super.onLoadFile(file);
    this.mode = "none";
    this.undoStack = [];
    this.draft = null;
    this.contentEl.empty();
    this.contentEl.addClass("html-workbench-view");
    this.buildToolbar();
    const body = this.contentEl.createDiv("html-workbench-body");
    this.frameHost = body.createDiv("html-workbench-frame");
    this.panelEl = body.createDiv("html-workbench-panel");
    this.showFrame(file);
    this.render();
  }

  override onload() {
    super.onload();
    // ページの外をクリックしたら、編集中の文字を保存する（ページ内のクリックはここに届かない）。
    this.registerDomEvent(this.containerEl.doc, "pointerdown", () => void this.frame?.call("commit"), { capture: true });
  }

  override async onUnloadFile(file: TFile) {
    if (this.frame) this.removeChild(this.frame);
    this.frame = null;
    this.contentEl.empty();
    await super.onUnloadFile(file);
  }

  override async onRename(file: TFile) {
    await super.onRename(file);
    this.showFrame(file);
    this.render();
  }

  private showFrame(file: TFile) {
    if (this.frame) this.removeChild(this.frame);
    this.frame = this.addChild(
      new HtmlFrame(this.app, this.frameHost, file, {
        partition: "persist:html-workbench",
        onReady: () => this.syncPage(),
        onEvent: (e) => this.onGuestEvent(e),
        shouldReload: () => file.stat.mtime !== this.savedMtime,
      }),
    );
  }

  private buildToolbar() {
    const bar = this.contentEl.createDiv("html-workbench-toolbar");
    this.buttons.clear();
    const add = (id: string, icon: string, label: string, run: (e: MouseEvent) => void) => {
      const button = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
      setIcon(button, icon);
      button.addEventListener("click", run);
      this.buttons.set(id, button);
    };
    add("annotate", "message-square-plus", t.annotate, () => this.toggleMode("annotate"));
    add("edit", "text-cursor-input", t.edit, () => this.toggleMode("edit"));
    add("undo", "undo-2", t.undo, () => void this.undo());
    this.hintEl = bar.createDiv("html-workbench-hint");
    add("zoom-out", "zoom-out", t.zoomOut, () => this.zoom(-0.1));
    add("zoom-in", "zoom-in", t.zoomIn, () => this.zoom(0.1));
    add("reload", "rotate-cw", t.reload, () => this.reload());
    add("export", "download", t.export, (e) => {
      const menu = new Menu();
      menu.addItem((i) => i.setTitle(t.exportPdf).setIcon("file-text").onClick(() => void this.exportAs("pdf")));
      menu.addItem((i) => i.setTitle(t.exportPng).setIcon("image").onClick(() => void this.exportAs("png")));
      menu.showAtMouseEvent(e);
    });
    add("browser", "external-link", t.openInBrowser, () => void this.openInBrowser());
  }

  // ---- 操作（コマンドからも呼ぶ） ----

  toggleMode(mode: Mode) {
    this.mode = this.mode === mode ? "none" : mode;
    this.draft = null;
    this.render();
    void this.frame?.call("setMode", this.mode);
    this.syncMarks();
  }

  reload() {
    void this.frame?.reload();
  }

  async openInBrowser() {
    if (!this.file) return;
    const error = await electron().shell.openPath(`${vaultBase(this.app)}/${this.file.path}`);
    if (error) new Notice(t.openFailed(error));
  }

  async exportAs(kind: "pdf" | "png") {
    const { file, frame } = this;
    if (!file || !frame) return;
    await frame.call("showOverlay", false);
    frame.webview.setZoomFactor(1);
    try {
      const data =
        kind === "png"
          ? (await capture(frame.webview, { format: "png" })).buffer
          : new Uint8Array(
              await frame.webview.printToPDF({ pageSize: "A4", printBackground: true, preferCSSPageSize: true }),
            ).buffer;
      const path = freePath(file.path, kind, (p) => !!this.app.vault.getAbstractFileByPath(p));
      await this.app.vault.createBinary(path, data);
      new Notice(t.exported(path));
    } catch (e) {
      console.error("html-workbench: export failed", e);
      new Notice(t.exportFailed(e instanceof Error ? e.message : String(e)));
    } finally {
      frame.webview.setZoomFactor(this.plugin.data.zoom);
      await frame.call("showOverlay", true);
    }
  }

  async copyRequest() {
    const { file } = this;
    if (!file || !this.notes.length) return;
    const html = decodeHtml(await this.app.vault.readBinary(file));
    const located = this.notes.map((n) => {
      const at = html === null ? null : locate(html, n.path, n.text);
      return { ...n, line: at?.line ?? null, tag: at?.tag ?? null };
    });
    await navigator.clipboard.writeText(buildRequest(file.path, located, t.request));
    new Notice(t.requestCopied);
  }

  async undo() {
    const last = this.undoStack.at(-1);
    if (!last || !this.file) return;
    if (decodeHtml(await this.app.vault.readBinary(this.file)) !== last.after) {
      new Notice(t.undoStale);
      return;
    }
    this.undoStack.pop();
    await this.save(this.file, last.after, last.before);
    this.reload();
    this.render();
  }

  // ---- 内部 ----

  private get notes(): Annotation[] {
    return (this.file && this.plugin.data.annotations[this.file.path]) || [];
  }

  private async setNotes(notes: Annotation[]) {
    if (!this.file) return;
    await this.plugin.setAnnotations(this.file.path, notes);
    this.render();
    this.syncMarks();
  }

  private zoom(step: number) {
    const zoom = Math.min(3, Math.max(0.3, Math.round((this.plugin.data.zoom + step) * 10) / 10));
    this.plugin.data.zoom = zoom;
    void this.plugin.save();
    this.frame?.webview.setZoomFactor(zoom);
  }

  private syncPage() {
    this.frame?.webview.setZoomFactor(this.plugin.data.zoom);
    void this.frame?.call("setMode", this.mode);
    this.syncMarks();
  }

  private syncMarks() {
    const paths = this.mode === "annotate" ? this.notes.map((n) => n.path) : [];
    if (this.mode === "annotate" && this.draft) paths.push(this.draft.path);
    void this.frame?.call("setMarks", paths);
  }

  private async onGuestEvent(e: GuestEvent) {
    if (e.type === "escape") this.toggleMode(this.mode);
    else if (e.type === "command") {
      (this.app as unknown as { commands: { executeCommandById(id: string): void } }).commands.executeCommandById(e.id);
    } else if (e.type === "pick" && this.mode === "annotate") {
      this.draft = { path: e.path, text: e.text, selector: e.selector };
      this.render();
      this.syncMarks();
      this.panelEl.querySelector("textarea")?.focus();
    } else if (e.type === "edit") await this.applyEdit(e);
  }

  private async applyEdit(e: Extract<GuestEvent, { type: "edit" }>) {
    if (!this.file) return;
    try {
      const html = decodeHtml(await this.app.vault.readBinary(this.file));
      if (html === null) {
        new Notice(t.notUtf8);
        this.reload();
        return;
      }
      const result = replaceText(html, e.path, e.textIndex, e.before, e.after);
      if (!result.ok) {
        new Notice(t.notInSource);
        this.reload();
        return;
      }
      await this.save(this.file, html, result.html);
      this.undoStack.push({ before: html, after: result.html });
      // 文字が空になると要素の数え方が変わるので、読み直して合わせる。
      if (!e.after) this.reload();
    } catch (error) {
      console.error("html-workbench: could not save", error);
      new Notice(t.saveFailed);
      this.reload();
    }
    this.render();
  }

  private async save(file: TFile, before: string, after: string) {
    const bytes = (s: string) => new TextEncoder().encode(s).buffer;
    await this.plugin.store.backup(file.path, bytes(before));
    await this.app.vault.modifyBinary(file, bytes(after));
    this.savedMtime = file.stat.mtime;
  }

  private render() {
    this.buttons.get("annotate")?.toggleClass("is-active", this.mode === "annotate");
    this.buttons.get("edit")?.toggleClass("is-active", this.mode === "edit");
    this.buttons.get("undo")?.toggle(this.undoStack.length > 0);
    this.hintEl.setText(MODE_HINT[this.mode]);
    this.panelEl.toggle(this.mode === "annotate");
    if (this.mode === "annotate") this.renderPanel();
  }

  private renderPanel() {
    const panel = this.panelEl;
    panel.empty();
    const list = panel.createDiv("html-workbench-notes");
    this.notes.forEach((note, i) => {
      const item = list.createDiv("html-workbench-note");
      const head = item.createDiv("html-workbench-note-head");
      head.createSpan({ cls: "html-workbench-badge", text: String(i + 1) });
      head.createSpan({ cls: "html-workbench-quote", text: note.text || note.selector });
      const remove = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t.removeNote } });
      setIcon(remove, "x");
      remove.addEventListener("click", () => void this.setNotes(this.notes.filter((n) => n.id !== note.id)));
      item.createDiv({ cls: "html-workbench-comment", text: note.comment });
    });
    if (!this.notes.length && !this.draft) {
      list.createDiv({ cls: "html-workbench-empty", text: t.noNotes });
    }

    if (this.draft) {
      const form = panel.createDiv("html-workbench-draft");
      form.createDiv({ cls: "html-workbench-quote", text: this.draft.text || this.draft.selector });
      const input = form.createEl("textarea", { attr: { rows: "3", placeholder: t.notePlaceholder } });
      input.value = this.draftText;
      input.addEventListener("input", () => (this.draftText = input.value));
      const submit = () => {
        const comment = input.value.trim();
        if (!comment || !this.draft) return;
        const note: Annotation = { ...this.draft, comment, id: crypto.randomUUID() };
        this.draft = null;
        this.draftText = "";
        void this.setNotes([...this.notes, note]);
      };
      input.addEventListener("keydown", (e) => {
        if (e.isComposing) return;
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
        else if (e.key === "Escape") {
          e.stopPropagation();
          this.draft = null;
          this.render();
          this.syncMarks();
        }
      });
      const add = form.createEl("button", { text: t.add, attr: { "aria-label": "⌘/Ctrl + Enter" } });
      add.addEventListener("click", submit);
    }

    if (this.notes.length) {
      const foot = panel.createDiv("html-workbench-foot");
      const clear = foot.createEl("button", { text: t.clearNotes });
      clear.addEventListener("click", () => void this.setNotes([]));
      const copy = foot.createEl("button", { cls: "mod-cta", text: t.copyRequest });
      copy.addEventListener("click", () => void this.copyRequest());
    }
  }
}
