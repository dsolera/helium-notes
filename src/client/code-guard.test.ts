import { describe, expect, test } from "bun:test";
import { CompletionContext, type CompletionSource } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { checklistCompletion } from "./checklist-completion";
import { outsideCode } from "./code-guard";
import { attributeAround, dueCompletion, dueValueAt } from "./due-completion";
import { linkCompletion } from "./link-completion";
import { repeatCompletion } from "./repeat-completion";
import { searchLinkCompletion } from "./search-link-completion";
import { tagCompletion } from "./tag-completion";
import { taskCompletion } from "./task-completion";

const NAMES = ["Garden plan", "Seeds"];
/** Each source, with the text that starts it. */
const SOURCES: [string, CompletionSource][] = [
  ["[due: ", (c) => dueCompletion(c)],
  ["[repeat: ", repeatCompletion],
  ["[list: ", checklistCompletion],
  ["[[", linkCompletion("Home", async () => ({ notes: NAMES, files: [] }), async () => [])],
  ["[[?i", searchLinkCompletion(async () => ({ tags: [], folders: [], attributes: [] }) as never)],
  ["#g", tagCompletion(async () => [{ tag: "garden", notes: 1 }])],
];

function at(doc: string) {
  const pos = doc.indexOf("‸");
  return { state: EditorState.create({ doc: doc.replace("‸", ""), extensions: markdown({ base: markdownLanguage }) }), pos };
}

async function offered(source: CompletionSource, doc: string, explicit = false): Promise<boolean> {
  const { state, pos } = at(doc);
  return (await outsideCode(source)(new CompletionContext(state, pos, explicit))) !== null;
}

describe("suggestions and code", () => {
  for (const [start, source] of SOURCES) {
    test(`${start}: in text, not in code nor after it`, async () => {
      for (const doc of [`a ${start}‸`, `\`code\` ${start}‸`, `a ${start}‸, then \`code\``, `\`\`\`\nx\n\`\`\`\n\na ${start}‸`]) {
        expect({ doc, offered: await offered(source, doc) }).toEqual({ doc, offered: true });
      }
      for (const doc of [`a \`${start}‸\``, `a \`${start}\`‸`, `a \`${start}\` and later‸`, `a \`\`x ${start}‸ y\`\``, `\`\`\`\na ${start}‸\n\`\`\``, `\`\`\`\na ${start}‸`, `~~~js\na ${start}‸\n~~~`]) {
        for (const explicit of [false, true]) expect({ doc, explicit, offered: await offered(source, doc, explicit) }).toEqual({ doc, explicit, offered: false });
      }
      // Code being typed, its closing backtick not there yet.
      expect(await offered(source, `a \`${start}‸`)).toBe(false);
      expect(await offered(source, `a \\\` ${start}‸`)).toBe(true);
    });
  }

  test("a link started before code does not reach into it", async () => {
    const links = SOURCES[3]![1];
    expect(await offered(links, "[[a `b‸` c")).toBe(false);
    expect(await offered(links, "[[a `b` c‸")).toBe(false);
  });

  test("task boxes: in a list, not in a code block", async () => {
    expect(await offered(taskCompletion, "* [‸")).toBe(true);
    expect(await offered(taskCompletion, "```\n* [‸\n```")).toBe(false);
    expect(await offered(taskCompletion, "* a\n\n  ```\n  * [‸")).toBe(false);
  });
});

test("an attribute's value is not looked for past code", () => {
  const value = (doc: string) => {
    const { state, pos } = at(doc);
    const v = dueValueAt(state, pos);
    return v && state.sliceDoc(v.from, v.to);
  };
  expect(value("Write `[due:` in a task, th‸en go on")).toBeNull();
  expect(value("Write `[due: x]` th‸en [due: 2027-01-01]")).toBeNull();
  expect(value("Write `[due:` then [due: 2027-‸01-01]")).toBe("2027-01-01");
  expect(value("[due: `x` ‸]")).toBeNull();
  const { state, pos } = at("`[due: 2027-01-‸01]`");
  expect(attributeAround(state, pos, "due")).toBeNull();
});
