// npm run smoke: 使い捨ての vault とプロファイルで本物の Obsidian を起動し、主な操作を一通り試す。
// 自分の vault・設定には触れない。
//   OBSIDIAN_BIN / OBSIDIAN_ASAR   使う Obsidian（既定: /Applications と手元の最新版）
//   SMOKE_SCREENSHOTS              画面の画像を保存するフォルダ
//   SMOKE_LANG                     ja か en（既定: ja）
//   SMOKE_KEEP=1                   使い捨ての vault を残す
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stringsFor } from "../../src/i18n.ts";
import { connect } from "./cdp.mjs";
import { createSandbox, PLUGIN_ID } from "./sandbox.mjs";

const STEP_MS = 15_000;
const shots = process.env.SMOKE_SCREENSHOTS;
const lang = process.env.SMOKE_LANG ?? "ja";
const strings = stringsFor(lang);
const sandbox = await createSandbox({ pluginDir: fileURLToPath(new URL("../../", import.meta.url)) });
const vaultFile = (p) => join(sandbox.vault, p);
const obsidian = await sandbox.launch();
let cdp;

const PRELUDE = `
  const L = ${JSON.stringify(strings)};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) { try { const v = await f(); if (v) return v; } catch {} } return null; };
  const plugin = () => app.plugins.plugins["${PLUGIN_ID}"];
  const view = () => app.workspace.getLeavesOfType("html-workbench-view")[0]?.view;
  const wv = () => view().contentEl.querySelector("webview");
  const guest = (code) => wv().executeJavaScript(code);
  const ready = () => until(() => guest("!!window.__hwb && document.readyState === 'complete'"));
  const button = (label) => view().contentEl.querySelector('[aria-label="' + label + '"]');
  const rectOf = async (sel) => { const f = wv().getBoundingClientRect(); const r = await guest("(()=>{const r=document.querySelector(" + JSON.stringify(sel) + ").getBoundingClientRect();return [r.left+Math.min(20,r.width/2),r.top+r.height/2]})()"); return [f.left + r[0], f.top + r[1]]; };
  // webview の中へ、本物と同じ（isTrusted な）入力を送る
  const contents = () => require("electron").remote.webContents.fromId(wv().getWebContentsId());
  const clickIn = async (sel) => { const f = wv().getBoundingClientRect(); const [x, y] = await rectOf(sel); const p = { x: Math.round(x - f.left), y: Math.round(y - f.top), button: "left", clickCount: 1 }; contents().focus(); contents().sendInputEvent({ type: "mouseMove", ...p }); contents().sendInputEvent({ type: "mouseDown", ...p }); contents().sendInputEvent({ type: "mouseUp", ...p }); await sleep(250); };
  // クリックが届いて編集が始まるまで待つ
  const editing = async () => { if (!(await until(() => guest("__hwb.isEditing()")))) throw new Error("編集が始まらない"); };
  const key = async (keyCode) => { contents().sendInputEvent({ type: "keyDown", keyCode }); contents().sendInputEvent({ type: "keyUp", keyCode }); await sleep(250); };
  // 画像の右端・中ほどの色。背景色のないページでも白くなるはず
  const edgeColor = async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext("2d"); x.drawImage(i, 0, 0); return [...x.getImageData(c.width - 4, c.height >> 1, 1, 1).data]; };
  const open = async (path) => { await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(path)); return ready(); };
`;
const run = (body, ms = STEP_MS) => cdp.evaluate(`(async () => { ${PRELUDE} ${body} })()`, ms);
const shot = async (name) => {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  await writeFile(join(shots, `${name}.png`), Buffer.from(data, "base64"));
};

const original = await readFile(vaultFile("report.html"), "utf8");
const steps = {
  "プラグインを有効にする": async () => {
    await run(`await until(() => window.app?.workspace?.layoutReady, 40000); localStorage.setItem("language", "${lang}"); await app.plugins.setEnable(true); (await until(() => document.querySelector(".modal-container"), 1500))?.remove();`, 45_000);
    assert.equal(await run(`await app.plugins.enablePluginAndSave("${PLUGIN_ID}"); return !!plugin();`), true);
    console.log(`     Obsidian ${await run(`return require("obsidian").apiVersion;`).catch(() => run(`return require("electron").ipcRenderer.sendSync("version");`))}`);
  },
  "HTML を開くと CSS とスクリプトが効く": async () => {
    const r = await run(`await until(() => app.vault.getFileByPath("report.html")); await open("report.html");
      return guest("[getComputedStyle(document.querySelector('h1')).color, document.querySelector('#drawn').textContent, typeof require]");`);
    assert.deepEqual(r, ["rgb(200, 0, 0)", "スクリプトで描画", "undefined"]);
    await shot("view");
  },
  "設定画面に項目が出て、変えた値が保存される": async () => {
    const r = await run(`app.setting.open(); app.setting.openTabById("${PLUGIN_ID}"); const tab = app.setting.activeTab;
      const input = await until(() => tab.containerEl.querySelector("input[type=text]"));
      const names = [...tab.containerEl.querySelectorAll(".setting-item-name")].map((e) => e.textContent);
      const area = tab.containerEl.querySelector("textarea").value; const buttons = [...tab.containerEl.querySelectorAll("button")].map((b) => b.textContent);
      input.value = "333"; input.dispatchEvent(new Event("input")); await sleep(300);
      const saved = (await plugin().loadData()).embedHeight; input.value = "480"; input.dispatchEvent(new Event("input")); await sleep(200); app.setting.close();
      return { names, area, buttons, saved };`);
    assert.deepEqual(r, { names: [strings.embedHeight, strings.excluded, strings.backups], area: "node_modules", buttons: [strings.openFolder], saved: 333 });
  },
  "ページは Obsidian 本体と別の保存領域で動く": async () => {
    assert.match(await run(`return contents().session.storagePath;`), /[\\/]Partitions[\\/]html-workbench$/);
  },
  "ほかから書き換えると自動で更新され、位置も保つ": async () => {
    await run(`await guest("scrollTo(0, 500)");`);
    await writeFile(vaultFile("report.html"), original.replace("先月より", "昨年より"));
    const r = await run(`const ok = await until(() => guest("document.body.innerText.includes('昨年より')")); await sleep(300); return [ok, await guest("scrollY")];`);
    assert.deepEqual(r, [true, 500]);
  },
  "参照している CSS の変更でも更新される": async () => {
    await writeFile(vaultFile("sub/style.css"), "h1 { color: rgb(0, 0, 200); }");
    assert.ok(await run(`return until(() => guest("getComputedStyle(document.querySelector('h1')).color === 'rgb(0, 0, 200)'"));`));
  },
  "文字を直すと、その文字だけが保存される": async () => {
    await run(`await guest("scrollTo(0, 0)"); button(L.edit).click(); await sleep(300); await clickIn("h1"); await editing(); await guest("document.execCommand('selectAll')"); contents().insertText("利益 <速報>"); await sleep(200); await key("Enter"); await until(() => button(L.undo).isShown());`);
    const now = await readFile(vaultFile("report.html"), "utf8");
    assert.equal(now, original.replace("先月より", "昨年より").replace("売上レポート &amp; 所感", "利益 &lt;速報&gt;"));
    await shot("edit");
  },
  "押した位置から書き始め、行間が狭くても隣の行と取り違えない": async () => {
    const r = await run(`await guest("(()=>{const p=document.createElement('p');p.id='caret';p.style.cssText='position:fixed;left:20px;top:20px;margin:0;font:20px/14px monospace;background:#fff;z-index:9';p.append('abcdef',document.createElement('br'),'ghijkl');document.body.append(p)})()");
      const at = async (x, y) => { const p = { x, y, button: "left", clickCount: 1 }; contents().focus(); contents().sendInputEvent({ type: "mouseDown", ...p }); contents().sendInputEvent({ type: "mouseUp", ...p }); await sleep(250); const v = await guest("[document.querySelector('#caret span')?.textContent, getSelection().anchorOffset]"); await key("Escape"); return v; };
      const w = await guest("(()=>{const r=document.createRange();r.selectNodeContents(document.querySelector('#caret').firstChild);return r.getBoundingClientRect().width/6})()");
      const x = Math.round(20 + w * 3); const first = await at(x, 32); const second = await at(x, 36);
      await guest("window.__saved = Document.prototype.caretPositionFromPoint; delete Document.prototype.caretPositionFromPoint; 0");
      const old = await at(x, 27); const typed = await guest("document.querySelector('#caret').innerText");
      await guest("if (window.__saved) Document.prototype.caretPositionFromPoint = window.__saved; document.querySelector('#caret').remove(); 0");
      return { first, second, old: old[0], typed };`);
    assert.deepEqual(r, { first: ["abcdef", 3], second: ["ghijkl", 3], old: "abcdef", typed: "abcdef\nghijkl" });
  },
  "アプリを切り替えても編集は続き、ページの外を押すと保存する": async () => {
    const before = await readFile(vaultFile("report.html"), "utf8");
    const editing = await run(`const win = require("electron").remote.getCurrentWindow(); await clickIn(".lead"); await editing(); await guest("document.execCommand('selectAll')"); await contents().insertText("途中"); await sleep(150); win.blur(); await sleep(400); const still = await guest("__hwb.isEditing()"); win.focus(); await sleep(300); return still;`);
    assert.equal(editing, true);
    assert.equal(await readFile(vaultFile("report.html"), "utf8"), before);
    await run(`document.querySelector(".workspace-tab-header-container").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await until(async () => !(await guest("__hwb.isEditing()"))); await sleep(400);`);
    assert.equal(await readFile(vaultFile("report.html"), "utf8"), before.replace("昨年より ", "途中"));
    await run(`button(L.undo).click(); await sleep(900); await ready();`);
    assert.equal(await readFile(vaultFile("report.html"), "utf8"), before);
  },
  "スクリプトが描いた文字は保存しない": async () => {
    const before = await readFile(vaultFile("report.html"), "utf8");
    await run(`await clickIn("#drawn"); contents().insertText("X"); await sleep(150); await key("Enter"); await sleep(900); await ready();`);
    assert.equal(await readFile(vaultFile("report.html"), "utf8"), before);
    assert.equal(await run(`return guest("document.querySelector('#drawn').textContent");`), "スクリプトで描画");
  },
  "元に戻せて、控えも残る": async () => {
    await run(`button(L.undo).click(); await sleep(900); await ready();`);
    assert.equal(await readFile(vaultFile("report.html"), "utf8"), original.replace("先月より", "昨年より"));
    const dir = await run(`return plugin().store.backupDir;`);
    assert.ok(dir.startsWith(join(sandbox.root)) || dir.includes("html-workbench-smoke-"), dir);
    assert.equal((await readdir(join(dir, (await readdir(dir))[0]))).length, 4);
  },
  "指摘を依頼文にまとめる": async () => {
    const r = await run(`button(L.annotate).click(); await sleep(300); await clickIn("h1");
      const input = await until(() => view().contentEl.querySelector("textarea")); input.value = "短くする"; input.dispatchEvent(new Event("input"));
      [...view().contentEl.querySelectorAll("button")].find((b) => b.textContent === L.add).click(); await sleep(300);
      let copied = ""; navigator.clipboard.writeText = async (s) => { copied = s; };
      [...view().contentEl.querySelectorAll("button")].find((b) => b.textContent === L.copyRequest).click(); await until(() => copied); delete navigator.clipboard.writeText; return copied;`);
    const { file, line, current, note } = strings.request;
    for (const part of [file("report.html"), `1. ${line(9, '<h1 id="title">')}`, current("売上レポート & 所感"), note + "短くする"]) {
      assert.ok(r.includes(part), `${part} がない:\n${r}`);
    }
    // モードを切ると目印が消え、入り直すとまた出る。紫（#7c5cff）の点の数で見る。
    const purple = `const purple = async () => { await sleep(500); const b = (await wv().capturePage()).toBitmap(); let n = 0; for (let i = 0; i < b.length; i += 4) if (Math.abs(b[i] - 255) < 12 && Math.abs(b[i + 1] - 92) < 25 && Math.abs(b[i + 2] - 124) < 25) n++; return n; };`;
    const marks = await run(`${purple} button(L.annotate).click(); const off = await purple(); button(L.annotate).click(); return [off, await purple()];`);
    assert.ok(marks[0] === 0 && marks[1] > 50, `目印の点の数: 切ったとき ${marks[0]}、入れたとき ${marks[1]}`);
    await shot("annotate");
  },
  "PDF と PNG に書き出す": async () => {
    await run(`await view().exportAs("pdf"); await view().exportAs("pdf"); await view().exportAs("png"); button(L.annotate).click();`);
    assert.equal((await readFile(vaultFile("report.pdf"))).subarray(0, 4).toString(), "%PDF");
    assert.ok(existsSync(vaultFile("report 1.pdf")));
    const png = await readFile(vaultFile("report.png"));
    assert.ok(png.readUInt32BE(20) > 3000, `高さ ${png.readUInt32BE(20)}`);
    assert.deepEqual(await run(`const data = await app.vault.readBinary(await until(() => app.vault.getFileByPath("report.png"))); return edgeColor(URL.createObjectURL(new Blob([data])));`), [255, 255, 255, 255]);
  },
  "ページ内のリンクは Obsidian のファイルとして開く": async () => {
    const r = await run(`await sleep(200); await clickIn("#next"); await until(() => view().file.path === "sub/next.html"); return view().file.path;`);
    assert.equal(r, "sub/next.html");
  },
  "ノートに埋め込める（閲覧・ライブプレビュー）": async () => {
    for (const mode of ["preview", "source"]) {
      const r = await run(`const leaf = app.workspace.getLeaf(false); await leaf.openFile(app.vault.getFileByPath("Embed.md"), { state: { mode: "${mode}", source: false } });
        const w = await until(() => leaf.view.contentEl.querySelector(".html-workbench-embed webview")); if (!w) return "webview がない: " + document.visibilityState + " " + (leaf.view.contentEl.querySelector(".html-workbench-embed")?.outerHTML ?? "埋め込みがない");
        return until(() => w.executeJavaScript("document.title"));`);
      assert.equal(r, "売上レポート", mode);
    }
    await run(`await sleep(800);`);
    await shot("embed");
  },
  "一覧にサムネイルが出て、本文で探せる": async () => {
    const r = await run(`await plugin().openGallery(); const g = app.workspace.getLeavesOfType("html-workbench-gallery")[0].view.contentEl;
      const thumbs = await until(() => g.querySelectorAll(".html-workbench-thumb img").length === 2, 20000);
      const s = g.querySelector("input"); s.value = "りんご"; s.dispatchEvent(new Event("input"));
      const hit = [...g.querySelectorAll(".html-workbench-card")].filter((c) => c.isShown()).map((c) => c.querySelector(".html-workbench-card-title").textContent);
      s.value = ""; s.dispatchEvent(new Event("input")); const image = g.querySelector(".html-workbench-thumb img"); await image.decode(); const c = document.createElement("canvas"); c.width = image.naturalWidth; c.height = image.naturalHeight; c.getContext("2d").drawImage(image, 0, 0); const color = [...c.getContext("2d").getImageData(c.width - 4, c.height >> 1, 1, 1).data]; return { thumbs: !!thumbs, width: image.naturalWidth, color, hit, left: g.querySelectorAll("webview").length };`, 25_000);
    assert.deepEqual(r, { thumbs: true, width: 560, color: [255, 255, 255, 255], hit: ["次のページ"], left: 0 });
    await shot("gallery");
  },
  "無効にすると後始末する": async () => {
    const r = await run(`await app.plugins.disablePlugin("${PLUGIN_ID}"); return [app.viewRegistry.typeByExtension.html ?? null, !!app.embedRegistry.embedByExtension.html];`);
    assert.deepEqual(r, [null, false]);
  },
};

let failed = 0;
try {
  cdp = await connect(obsidian.port, 40_000);
  for (const [name, step] of Object.entries(steps)) {
    try {
      await step();
      console.log(`ok   ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}\n     ${String(e.message).slice(0, 1200)}`);
      if (name === "プラグインを有効にする") break;
      await shot(`fail-${failed}`).catch(() => {});
    }
  }
  if (cdp.pluginErrors.length) {
    failed++;
    console.log(`FAIL プラグインのエラー:\n${cdp.pluginErrors.join("\n").slice(0, 2000)}`);
  }
} finally {
  cdp?.close();
  await obsidian.stop();
  await sandbox.dispose();
}
process.exit(failed ? 1 : 0);
