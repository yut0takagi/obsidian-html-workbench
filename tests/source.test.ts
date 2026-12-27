import { describe, expect, it } from "vitest";
import { decodeHtml, locate, replaceText } from "../src/source";
import type { NodePath } from "../src/types";

const html = `<!DOCTYPE html>
<html><head><title>t</title></head>
<body>
  <h1 class="a">売上 &amp; 所感</h1>
  <p>先月より <b>12%</b> 伸びた。</p>
  <table><tr><td>セル</td></tr></table>
  <div id="drawn"></div>
</body></html>`;
const at = (...steps: [string, number][]): NodePath => [["html", 0], ["body", 1], ...steps];

describe("replaceText", () => {
  it("対象の文字だけを差し替え、ほかは 1 文字も変えない", () => {
    const r = replaceText(html, at(["p", 1]), 1, " 伸びた。", " 減った。");
    expect(r).toEqual({ ok: true, html: html.replace("伸びた", "減った") });
  });
  it("実体参照を含む文字を直しても HTML として正しい", () => {
    const r = replaceText(html, at(["h1", 0]), 0, "売上 & 所感", "売上 <速報> & 所感");
    expect(r).toEqual({ ok: true, html: html.replace("売上 &amp; 所感", "売上 &lt;速報&gt; &amp; 所感") });
  });
  it("省略された tbody をブラウザと同じ構造でたどる", () => {
    const r = replaceText(html, at(["table", 2], ["tbody", 0], ["tr", 0], ["td", 0]), 0, "セル", "値");
    expect(r).toEqual({ ok: true, html: html.replace("セル", "値") });
  });
  it("元の HTML にない文字（スクリプトの描画）は直さない", () => {
    expect(replaceText(html, at(["div", 3]), 0, "描画", "x")).toEqual({ ok: false });
  });
  it("元の文字が表示と食い違うときは直さない", () => {
    expect(replaceText(html, at(["p", 1]), 1, "古い", "x")).toEqual({ ok: false });
  });
  it("タグ名が違う位置は直さない", () => {
    expect(replaceText(html, at(["div", 1]), 1, " 伸びた。", "x")).toEqual({ ok: false });
  });
  it("script の中身は直さない", () => {
    const s = "<body><script>var a=1</script></body>";
    expect(replaceText(s, at(["script", 0]), 0, "var a=1", "var a=2")).toEqual({ ok: false });
  });
  it("CRLF と BOM を保つ", () => {
    const s =
      "\uFEFF<!DOCTYPE html>\r\n<html><head></head>\r\n<body>\r\n<p>一\r\n二</p>\r\n<p>三</p></body></html>";
    expect(replaceText(s, at(["p", 1]), 0, "三", "四")).toEqual({ ok: true, html: s.replace("三", "四") });
    expect(replaceText(s, at(["p", 0]), 0, "一\n二", "一\n五")).toEqual({ ok: true, html: s.replace("二", "五") });
  });
});

describe("locate", () => {
  it("行番号と開始タグを返す", () => {
    expect(locate(html, at(["h1", 0]), "売上 & 所感")).toEqual({ line: 4, tag: '<h1 class="a">' });
  });
  it("表示の文字が元と違えば null", () => {
    expect(locate(html, at(["div", 3]), "描画")).toBeNull();
  });
});

describe("decodeHtml", () => {
  const bytes = (...b: number[]) => new Uint8Array(b).buffer;
  it("UTF-8 は BOM ごと読む", () => expect(decodeHtml(bytes(0xef, 0xbb, 0xbf, 0x61))).toBe("\uFEFFa"));
  it("UTF-8 でなければ null", () => expect(decodeHtml(bytes(0x82, 0xa0))).toBeNull());
});
