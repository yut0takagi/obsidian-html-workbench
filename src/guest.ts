import type { GuestEvent, Mode, NodePath } from "./types";

export interface GuestApi {
  /** 次の出来事を 1 つ返す（起きるまで待つ） */
  next(): Promise<GuestEvent>;
  setMode(mode: Mode): void;
  setMarks(paths: NodePath[]): void;
  showOverlay(visible: boolean): void;
  isEditing(): boolean;
  /** 編集中の文字を確定する */
  commit(): void;
  /** ページが参照しているローカルファイルの URL */
  uses(): string[];
}

/**
 * ページの中で動く。文字列にして送り込むので、外の変数や関数を使ってはいけない。
 * 見た目の指定は、ページの CSP に止められないよう style プロパティだけで行う。
 */
function guest() {
  const w = window as unknown as { __hwb?: GuestApi };
  // Obsidian の document ではなく、開いたページの document。
  const { document: page } = window;
  const css = (el: HTMLElement, props: Record<string, string>) => {
    for (const [name, value] of Object.entries(props)) el.style.setProperty(name, value);
  };
  // 開いたページには Obsidian の createEl がないので、標準の方法で作る。
  const make = (tag: "div" | "span") => page.createElement(tag);
  if (w.__hwb) return;

  const queue: GuestEvent[] = [];
  let waiting: ((e: GuestEvent) => void) | null = null;
  const emit = (e: GuestEvent) => {
    if (waiting) {
      waiting(e);
      waiting = null;
    } else queue.push(e);
  };

  let mode: Mode = "none";
  let marks: NodePath[] = [];
  let editor: { span: HTMLElement; text: Text; path: NodePath; textIndex: number; before: string } | null = null;

  const root = page.documentElement;
  const overlay = make("div");
  css(overlay, { "all": "initial", "position": "fixed", "inset": "0", "pointer-events": "none", "z-index": "2147483647" });
  const shadow = overlay.attachShadow({ mode: "closed" });
  const box = make("div");
  css(box, { "position": "fixed", "display": "none", "box-sizing": "border-box", "border": "2px solid #7c5cff", "background": "rgba(124,92,255,.12)", "border-radius": "3px" });
  const badges = make("div");
  shadow.append(box, badges);
  root.append(overlay);

  const pathOf = (el: Element): NodePath => {
    const path: NodePath = [];
    for (let e: Element | null = el; e; e = e.parentElement) {
      const siblings: Element[] = e.parentElement ? Array.from(e.parentElement.children) : [e];
      path.unshift([e.localName.toLowerCase(), siblings.indexOf(e)]);
    }
    return path;
  };
  const resolve = (path: NodePath): Element | null => {
    let el: Element | null = root;
    for (const [tag, index] of path.slice(1)) {
      el = el?.children[index] ?? null;
      if (!el || el.localName.toLowerCase() !== tag) return null;
    }
    return el;
  };
  const selectorOf = (el: Element) => {
    if (el.id) return `${el.localName}#${el.id}`;
    const own = [el.localName, ...Array.from(el.classList).slice(0, 2)].join(".");
    const near = el.parentElement?.closest("[id]");
    return near ? `#${near.id} ${own}` : own;
  };

  const place = (node: HTMLElement, target: Element | null) => {
    const r = target?.getBoundingClientRect();
    css(node, { display: r && (r.width || r.height) ? "block" : "none" });
    if (!r) return;
    css(node, { left: `${r.left}px` });
    css(node, { top: `${r.top}px` });
    css(node, { width: `${r.width}px` });
    css(node, { height: `${r.height}px` });
  };
  const drawMarks = () => {
    badges.replaceChildren(
      ...marks.map((path, i) => {
        const frame = make("div");
        css(frame, { "position": "fixed", "box-sizing": "border-box", "border": "1.5px dashed #7c5cff", "border-radius": "3px" });
        const badge = make("div");
        badge.textContent = String(i + 1);
        css(badge, { "position": "absolute", "left": "-1px", "top": "-1px", "min-width": "18px", "height": "18px", "padding": "0 5px", "box-sizing": "border-box", "border-radius": "9px", "background": "#7c5cff", "color": "#fff", "font": "600 11px/18px system-ui,sans-serif", "text-align": "center" });
        frame.append(badge);
        place(frame, resolve(path));
        return frame;
      }),
    );
  };
  let drawing = 0;
  const redraw = () => {
    window.cancelAnimationFrame(drawing);
    drawing = window.requestAnimationFrame(drawMarks);
  };
  addEventListener("scroll", redraw, true);
  addEventListener("resize", redraw);
  new ResizeObserver(redraw).observe(page.body ?? root);

  const targetOf = (e: Event) => {
    const t = e.composedPath()[0];
    return t instanceof Element && t !== overlay ? t : null;
  };

  /** 押した場所にある行の、縦の中心。行間が狭いと上下の行の矩形が重なるので、中心がいちばん近い行を選ぶ。 */
  const lineAt = (node: Node, x: number, y: number): number | null => {
    const range = page.createRange();
    range.selectNodeContents(node);
    const middles = Array.from(range.getClientRects())
      .filter((r) => x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4)
      .map((r) => (r.top + r.bottom) / 2);
    return middles.sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0] ?? null;
  };
  /** 押した場所にある、直せる文字。 */
  const textAt = (x: number, y: number): Text | null => {
    const el = page.elementFromPoint(x, y);
    if (!el || el.closest("script,style,textarea,noscript,svg")) return null;
    let nearest: Text | null = null;
    let distance = Infinity;
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType !== 3 || !(node as Text).data.trim()) continue;
      const middle = lineAt(node, x, y);
      if (middle === null || Math.abs(middle - y) >= distance) continue;
      nearest = node as Text;
      distance = Math.abs(middle - y);
    }
    return nearest;
  };

  const finishEdit = (save: boolean) => {
    if (!editor) return;
    const { span, text, path, textIndex, before } = editor;
    editor = null;
    let after = (span.textContent ?? "").replace(/\r/g, "");
    if (!before.includes("\u00a0")) after = after.replace(/\u00a0/g, " ");
    text.data = save ? after : before;
    span.replaceWith(text);
    if (save && after !== before) emit({ type: "edit", path, textIndex, before, after });
  };
  const startEdit = (text: Text, x: number, y: number) => {
    const parent = text.parentElement as Element;
    const textIndex = Array.from(parent.childNodes)
      .filter((n) => n.nodeType === 3)
      .indexOf(text);
    const path = pathOf(parent);
    const span = make("span");
    css(span, { "all": "unset", "outline": "2px solid #7c5cff", "outline-offset": "2px", "border-radius": "2px", "cursor": "text", "-webkit-user-modify": "read-write-plaintext-only", "user-select": "text" });
    span.contentEditable = "plaintext-only";
    text.replaceWith(span);
    editor = { span, text, path, textIndex, before: text.data };
    span.textContent = text.data;
    // ほかのアプリへ切り替えただけなら、書きかけで保存せずに待つ。
    span.addEventListener("blur", () => {
      if (page.hasFocus()) finishEdit(true);
    });
    span.focus();
    // Chromium 128 より古い Obsidian にはこの関数がない。そのときは文字の末尾から始める。
    const caret = (page as Partial<Document>).caretPositionFromPoint?.call(page, x, lineAt(span, x, y) ?? y);
    if (caret && span.contains(caret.offsetNode)) getSelection()?.collapse(caret.offsetNode, caret.offset);
    else getSelection()?.collapse(span, span.childNodes.length);
  };

  // 指摘・編集の間は、ページ側のクリック処理やリンクを動かさない。
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick"]) {
    addEventListener(
      type,
      (e) => {
        if (mode === "none") return;
        if (editor?.span.contains(e.target as Node)) {
          e.stopImmediatePropagation();
          return;
        }
        e.stopImmediatePropagation();
        e.preventDefault();
        if (type === "pointerdown") finishEdit(true);
        if (type !== "click" || !e.isTrusted) return;
        const { clientX, clientY } = e as MouseEvent;
        if (mode === "annotate") {
          const el = targetOf(e);
          if (!el) return;
          const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
          emit({ type: "pick", path: pathOf(el), text, selector: selectorOf(el) });
        } else {
          const text = textAt(clientX, clientY);
          if (text) startEdit(text, clientX, clientY);
        }
      },
      true,
    );
  }
  addEventListener(
    "mousemove",
    (e) => {
      if (mode === "none" || editor) {
        css(box, { display: "none" });
        return;
      }
      place(box, mode === "annotate" ? targetOf(e) : (textAt(e.clientX, e.clientY)?.parentElement ?? null));
    },
    true,
  );
  root.addEventListener("mouseleave", () => css(box, { display: "none" }));

  addEventListener(
    "keydown",
    (e) => {
      if (!e.isTrusted) return;
      const mod = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
      const command = mod && ({ p: "command-palette:open", o: "switcher:open" } as Record<string, string>)[e.key];
      if (command) {
        e.preventDefault();
        e.stopImmediatePropagation();
        emit({ type: "command", id: command });
      } else if (editor) {
        e.stopImmediatePropagation();
        // 日本語の変換を確定する Enter では閉じない。
        if (e.isComposing) return;
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          finishEdit(e.key === "Enter");
        }
      } else if (e.key === "Escape" && mode !== "none") {
        e.stopImmediatePropagation();
        emit({ type: "escape" });
      }
    },
    true,
  );

  // ページ自身のリンク処理を先に通すため、bubble の最後で受ける。
  const onLink = (e: MouseEvent) => {
    if (e.defaultPrevented || !e.isTrusted || mode !== "none" || e.button > 1) return;
    const link = e.composedPath().find((n) => n instanceof HTMLAnchorElement && n.href) as HTMLAnchorElement | undefined;
    if (!link || link.hasAttribute("download") || /^(javascript|blob|data):/i.test(link.href)) return;
    if (link.href.split("#")[0] === location.href.split("#")[0]) return;
    e.preventDefault();
    emit({ type: "link", url: link.href, newTab: e.metaKey || e.ctrlKey || e.button === 1 });
  };
  addEventListener("click", onLink);
  addEventListener("auxclick", onLink);

  w.__hwb = {
    next: () =>
      new Promise((done) => {
        const e = queue.shift();
        if (e) done(e);
        else waiting = done;
      }),
    setMode(next) {
      finishEdit(true);
      mode = next;
      css(box, { display: "none" });
      css(root, { cursor: next === "annotate" ? "crosshair" : "" });
    },
    setMarks(next) {
      marks = next;
      drawMarks();
    },
    showOverlay: (visible) => css(overlay, { display: visible ? "block" : "none" }),
    isEditing: () => editor !== null,
    commit: () => finishEdit(true),
    uses: () =>
      Array.from(page.querySelectorAll<HTMLElement>("link[href],script[src],img[src],iframe[src],source[src]"))
        .map((el) => (el as HTMLLinkElement).href || (el as HTMLImageElement).src)
        .filter((url) => typeof url === "string" && url.startsWith("file:")),
  };
}

export const GUEST_SCRIPT = `(${guest.toString()})()`;
