import { FileSystemAdapter, type App } from "obsidian";

declare global {
  interface HTMLElementTagNameMap {
    webview: WebviewTag;
  }
}

export interface WebviewTag extends HTMLElement {
  src: string;
  partition: string;
  executeJavaScript<T = unknown>(code: string): Promise<T>;
  reloadIgnoringCache(): void;
  setZoomFactor(factor: number): void;
  setAudioMuted(muted: boolean): void;
  printToPDF(options: object): Promise<Uint8Array>;
  getWebContentsId(): number;
}

interface Debugger {
  attach(version: string): void;
  detach(): void;
  sendCommand(method: string, params?: object): Promise<unknown>;
}

interface Electron {
  shell: { openExternal(url: string): Promise<void>; openPath(path: string): Promise<string> };
  remote: {
    app: { getPath(name: string): string };
    webContents: { fromId(id: number): { debugger: Debugger } | undefined };
  };
}

export const electron = (): Electron => (window as unknown as { require(name: string): Electron }).require("electron");

export function vaultBase(app: App): string {
  const { adapter } = app.vault;
  if (!(adapter instanceof FileSystemAdapter)) throw new Error("This plugin needs a vault on the local disk");
  return adapter.getBasePath();
}

const MAX_PIXELS = 16_384;

type Capture = { format: "png" } | { format: "jpeg"; width: number };

/**
 * ページを撮る。PNG は画面外まで含めた全体（長すぎるページは縮める）、JPEG は見えている範囲を指定の幅で。
 * 背景色のないページは webview の中では透明なので、ブラウザと同じ白地を敷く。
 */
export async function capture(webview: WebviewTag, options: Capture): Promise<Uint8Array<ArrayBuffer>> {
  const contents = electron().remote.webContents.fromId(webview.getWebContentsId());
  if (!contents) throw new Error("The page is not available");
  const dbg = contents.debugger;
  const dpr = window.devicePixelRatio;
  dbg.attach("1.3");
  try {
    const full = options.format === "png";
    const metrics = (await dbg.sendCommand("Page.getLayoutMetrics")) as {
      cssContentSize: { width: number; height: number };
      cssVisualViewport: { clientWidth: number; clientHeight: number };
    };
    const width = full ? metrics.cssContentSize.width : metrics.cssVisualViewport.clientWidth;
    const height = full ? metrics.cssContentSize.height : metrics.cssVisualViewport.clientHeight;
    const scale = full ? Math.min(1, MAX_PIXELS / (Math.max(width, height) * dpr)) : options.width / (width * dpr);
    const shot = (await dbg.sendCommand("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: full,
      clip: { x: 0, y: 0, width, height, scale },
    })) as { data: string };
    const png = Uint8Array.from(atob(shot.data), (c) => c.charCodeAt(0));
    return await onWhite(png, `image/${options.format}`);
  } finally {
    dbg.detach();
  }
}

async function onWhite(png: Uint8Array<ArrayBuffer>, type: string): Promise<Uint8Array<ArrayBuffer>> {
  const image = await createImageBitmap(new Blob([png], { type: "image/png" }));
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the image");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, image.width, image.height);
  context.drawImage(image, 0, 0);
  image.close();
  return new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.75 })).arrayBuffer());
}
