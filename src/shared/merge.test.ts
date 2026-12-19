import { describe, expect, test } from "bun:test";
import { mergeTexts } from "./merge";

const BASE = "# Garden plan\n\n- Tomatoes\n- Beans\n- Peas\n\nNotes\n";

describe("three-way merge of a note", () => {
  test("changes to different lines are both kept", () => {
    const mine = BASE.replace("- Beans", "- Broad beans");
    const theirs = BASE.replace("Notes", "Notes: water daily");
    expect(mergeTexts(BASE, mine, theirs)).toEqual({ text: BASE.replace("- Beans", "- Broad beans").replace("Notes", "Notes: water daily"), overlaps: 0 });
  });

  test("neighbouring lines do not overlap", () => {
    const mine = BASE.replace("- Tomatoes", "- [x] Tomatoes");
    const theirs = BASE.replace("- Beans", "- [x] Beans");
    expect(mergeTexts(BASE, mine, theirs).text).toBe(BASE.replace("- Tomatoes", "- [x] Tomatoes").replace("- Beans", "- [x] Beans"));
  });

  test("the same change on both sides is kept once", () => {
    const both = BASE.replace("- Peas", "- Peas\n- Leeks");
    expect(mergeTexts(BASE, both, both.replace("Notes", "More notes"))).toEqual({ text: both.replace("Notes", "More notes"), overlaps: 0 });
  });

  test("additions at the end from both sides overlap; each side wins when preferred", () => {
    const mine = BASE + "Mine\n";
    const theirs = BASE + "Theirs\n";
    expect(mergeTexts(BASE, mine, theirs)).toEqual({ text: mine, overlaps: 1 });
    expect(mergeTexts(BASE, mine, theirs, "theirs")).toEqual({ text: theirs, overlaps: 1 });
  });

  test("the same line changed differently overlaps; the rest still merges", () => {
    const mine = BASE.replace("- Beans", "- Runner beans").replace("# Garden plan", "# Garden plan 2027");
    const theirs = BASE.replace("- Beans", "- French beans").replace("Notes", "Notes!");
    expect(mergeTexts(BASE, mine, theirs)).toEqual({ text: mine.replace("Notes", "Notes!"), overlaps: 1 });
    expect(mergeTexts(BASE, mine, theirs, "theirs").text).toBe(theirs.replace("# Garden plan", "# Garden plan 2027"));
  });

  test("a line added next to a line changed on the other side is kept with it", () => {
    const mine = BASE.replace("- Peas", "- Sweet peas");
    expect(mergeTexts(BASE, mine, BASE.replace("- Peas", "- Peas\n- Leeks"))).toEqual({ text: mine.replace("- Sweet peas", "- Sweet peas\n- Leeks"), overlaps: 0 });
    expect(mergeTexts(BASE, mine, BASE.replace("- Peas", "- Leeks\n- Peas"))).toEqual({ text: mine.replace("- Sweet peas", "- Leeks\n- Sweet peas"), overlaps: 0 });
  });

  test("a line removed on one side and changed on the other overlaps", () => {
    expect(mergeTexts(BASE, BASE.replace("- Peas\n", ""), BASE.replace("- Peas", "- Sweet peas")).overlaps).toBe(1);
  });

  test("line endings and the final line break are kept as written", () => {
    const base = "A\r\nB\r\nC";
    expect(mergeTexts(base, "A1\r\nB\r\nC", "A\r\nB\r\nC2")).toEqual({ text: "A1\r\nB\r\nC2", overlaps: 0 });
    expect(mergeTexts("", "Mine", "")).toEqual({ text: "Mine", overlaps: 0 });
    expect(mergeTexts("x\n", "x\ny\n", "w\nx\n")).toEqual({ text: "w\nx\ny\n", overlaps: 0 });
  });
});
