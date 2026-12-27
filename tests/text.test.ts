import { describe, expect, it } from "vitest";
import { stringsFor } from "../src/i18n";
import { fileUrl, freePath, isOpenableUrl, vaultPathFromUrl } from "../src/paths";
import { buildRequest } from "../src/request";
import { excerpt, isExcluded, matches } from "../src/search";

describe("paths", () => {
  it("日本語・空白・# を含むパスを往復できる", () => {
    const url = fileUrl("/Users/a/vault", "資料/1 #2?.html");
    expect(url).toBe("file:///Users/a/vault/%E8%B3%87%E6%96%99/1%20%232%3F.html");
    expect(vaultPathFromUrl("/Users/a/vault", url + "#top")).toBe("資料/1 #2?.html");
  });
  it("Windows のパス", () => {
    expect(fileUrl("C:\\v", "a/b.html")).toBe("file:///C:/v/a/b.html");
    expect(vaultPathFromUrl("C:\\v", "file:///C:/v/a/b.html")).toBe("a/b.html");
  });
  it("vault の外は null", () => {
    expect(vaultPathFromUrl("/Users/a/vault", "file:///Users/a/vault2/x.html")).toBeNull();
    expect(vaultPathFromUrl("/Users/a/vault", "https://example.com/")).toBeNull();
    expect(vaultPathFromUrl("/Users/a/vault", "file:///Users/a/vault/../x.html")).toBeNull();
  });
  it("書き出し先は既存ファイルを避ける", () => {
    const used = new Set(["d/r.pdf", "d/r 1.pdf"]);
    expect(freePath("d/r.html", "pdf", (p) => used.has(p))).toBe("d/r 2.pdf");
  });
  it("外に渡す URL を絞る", () => {
    expect(["https://a", "mailto:a@b", "obsidian://open?file=a"].every(isOpenableUrl)).toBe(true);
    const refused = ["file:///a", "javascript:1", "obsidian://advanced-uri?x", "obsidian://openx", "vscode://x"];
    expect(refused.some(isOpenableUrl)).toBe(false);
  });
});

it("Claude に渡す依頼文", () => {
  const text = buildRequest("資料/r.html", [
    { id: "1", path: [], text: "売上", selector: "h1.a", comment: "短く\nして", line: 4, tag: '<h1 class="a">' },
    { id: "2", path: [], text: "", selector: "div#d", comment: "赤く", line: null, tag: null },
  ], stringsFor("ja").request);
  expect(text).toBe(
    [
      "次の HTML を、下の指摘どおりに直してください。指摘していない箇所は変えないでください。",
      "",
      "ファイル: 資料/r.html",
      "",
      '1. 4 行目 `<h1 class="a">`',
      "   - 今の表示: 「売上」",
      "   - 指摘: 短く",
      "     して",
      "2. `div#d`（元の HTML に見当たらない要素。スクリプトの描画と思われます）",
      "   - 指摘: 赤く",
      "",
    ].join("\n"),
  );
});

it("日本語以外では英語の依頼文になる", () => {
  const note = { id: "1", path: [], text: "Sales", selector: "h1", comment: "Shorten", line: 4, tag: "<h1>" };
  const text = buildRequest("r.html", [note], stringsFor("de").request);
  expect(text).toContain('File: r.html\n\n1. Line 4 `<h1>`\n   - Current text: "Sales"\n   - Note: Shorten\n');
});

describe("search", () => {
  it("空白区切りの語をすべて含むか（全角・大文字小文字を問わない）", () => {
    expect(matches("売上 Report 2026", "ＲＥＰＯＲＴ　売上")).toBe(true);
    expect(matches("売上", "売上 利益")).toBe(false);
    expect(matches("なんでも", " ")).toBe(true);
  });
  it("ヒットの前後を切り出す", () => {
    expect(excerpt("あ".repeat(50) + "りんご" + "い".repeat(80), "りんご", 40)).toMatch(/^….*りんご.*…$/);
    expect(excerpt("本文", "", 40)).toBe("本文");
  });
  it("除外フォルダ", () => {
    expect(isExcluded("a/node_modules/x.html", ["node_modules"])).toBe(true);
    expect(isExcluded("記録/アーカイブ/x.html", ["記録/アーカイブ"])).toBe(true);
    expect(isExcluded("記録/x.html", ["記録/アーカイブ"])).toBe(false);
  });
});
