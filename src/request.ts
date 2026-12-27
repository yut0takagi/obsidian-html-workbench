import type { LocatedAnnotation } from "./types";

/** 指摘を、Claude に貼る修正依頼の文にまとめる。 */
export function buildRequest(file: string, notes: LocatedAnnotation[]): string {
  const items = notes.map((n, i) => {
    const where =
      n.line === null
        ? `\`${n.selector}\`（元の HTML に見当たらない要素。スクリプトの描画と思われます）`
        : `${n.line} 行目 \`${n.tag}\``;
    const lines = [`${i + 1}. ${where}`];
    if (n.text) lines.push(`   - 今の表示: 「${n.text}」`);
    lines.push(`   - 指摘: ${n.comment.replace(/\n/g, "\n     ")}`);
    return lines.join("\n");
  });
  return `次の HTML を、下の指摘どおりに直してください。指摘していない箇所は変えないでください。

ファイル: ${file}

${items.join("\n")}
`;
}
