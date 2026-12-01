/** What other apps share becomes a note's text (Requirements: 35). */
import { describe, expect, test } from "bun:test";
import { sharedMarkdown } from "./share";

const s = (title: string, text: string, url = "") => sharedMarkdown({ title, text, url });

describe("shared text as Markdown", () => {
  test("a web page from Chrome (title, address in text) is a link with the title", () => {
    expect(s("Growing tomatoes", "https://example.com/tomatoes")).toBe("[Growing tomatoes](https://example.com/tomatoes)");
  });

  test("the address in url, repeated in the text, appears once; other text follows", () => {
    expect(s("Seeds", "Look at this https://x.test/a", "https://x.test/a")).toBe("[Seeds](https://x.test/a)\n\nLook at this");
  });

  test("a link without a title shows its address; brackets in titles are escaped", () => {
    expect(s("", "https://x.test/a")).toBe("[https://x.test/a](https://x.test/a)");
    expect(s("[Draft] plan", "", "https://x.test/p")).toBe("[\\[Draft\\] plan](https://x.test/p)");
  });

  test("an address with spaces or brackets is put in angle brackets", () => {
    expect(s("T", "", "https://x.test/a (1)")).toBe("[T](<https://x.test/a (1)>)");
  });

  test("text with a title of its own gets it as its heading; plain text stays as it is", () => {
    expect(s("Shopping", "milk\neggs")).toBe("# Shopping\n\nmilk\neggs");
    expect(s("", "just a thought")).toBe("just a thought");
    expect(s("Same start", "Same start and more")).toBe("Same start and more");
    expect(s("Only a title", "")).toBe("Only a title");
    expect(s("", "")).toBe("");
  });
});
