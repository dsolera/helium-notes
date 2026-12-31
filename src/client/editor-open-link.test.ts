import { expect, test } from "bun:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { externalLinkAt } from "./editor-open-link";

/** The address opened at `‸`. */
function at(doc: string): string | null {
  const state = EditorState.create({ doc: doc.replace("‸", ""), extensions: markdown({ base: markdownLanguage }) });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return externalLinkAt(state, doc.indexOf("‸"))?.address ?? null;
}

test("an external link opens from anywhere in it, its edges included", () => {
  for (const doc of ["‸https://a.org/x", "https://a.org/x‸", "See https://a.‸org/x.", "[the ‸docs](https://a.org/x)", '[docs](https://a.‸org/x "T")', "<https://a.org/x>‸", "![](https://a.org/‸x)", "[a]: https://a.‸org/x"]) {
    expect({ doc, address: at(doc) }).toEqual({ doc, address: "https://a.org/x" });
  }
});

test("nothing else opens: other places, code, links of the notes, other protocols", () => {
  for (const doc of ["‸See https://a.org", "`https://a.‸org`", "```\nhttps://a.‸org\n```", "[[No‸te]]", "[a](No‸te.md)", "[a](/No‸te)", "<anna@‸a.org>", "[a](mailto:anna@‸a.org)", "[a](javascript:al‸ert)", "‸", "a\n‸\nhttps://a.org"]) {
    expect({ doc, address: at(doc) }).toEqual({ doc, address: null });
  }
});
