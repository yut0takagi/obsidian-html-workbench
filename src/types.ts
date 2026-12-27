/** 要素の位置。html から順に [タグ名, 親の中で何番目の要素か] を並べる。 */
export type NodePath = [tag: string, index: number][];

export interface Annotation {
  id: string;
  path: NodePath;
  /** 要素に表示されていた文字（空白を詰めて短くしたもの） */
  text: string;
  selector: string;
  comment: string;
}

export interface LocatedAnnotation extends Annotation {
  line: number | null;
  tag: string | null;
}

export type Mode = "none" | "annotate" | "edit";

/** ページの中のスクリプトから届く出来事 */
export type GuestEvent =
  | { type: "link"; url: string; newTab: boolean }
  | { type: "pick"; path: NodePath; text: string; selector: string }
  | { type: "edit"; path: NodePath; textIndex: number; before: string; after: string }
  | { type: "escape" }
  | { type: "command"; id: string };
