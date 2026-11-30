import { describe, expect, test } from "bun:test";
import { attachmentMarkdown, isImageName, resolveEmbed, resolveRelative, resolveWikilinkFile } from "./links";

describe("attachment links", () => {
  test("images are embedded, other files linked", () => {
    expect(attachmentMarkdown("seedlings.png")).toBe("![seedlings](attachments/seedlings.png)");
    expect(attachmentMarkdown("Scan.JPEG")).toBe("![Scan](attachments/Scan.JPEG)");
    expect(attachmentMarkdown("seed list.txt")).toBe("[seed list.txt](attachments/seed%20list.txt)");
    expect(isImageName("clip.mp4")).toBe(false);
    expect(isImageName("README")).toBe(false);
  });

  test("characters that would break the link are encoded, and the link leads back to the file", () => {
    const md = attachmentMarkdown("plan (v2) [final] #3?.pdf");
    expect(md).toBe("[plan (v2) \\[final\\] #3?.pdf](attachments/plan%20%28v2%29%20%5Bfinal%5D%20%233%3F.pdf)");
    const href = /\]\((.*)\)$/.exec(md)![1]!;
    expect(resolveRelative(href, "projects/Plan")).toBe("projects/attachments/plan (v2) [final] #3?.pdf");
    expect(attachmentMarkdown("città 100%.jpg")).toBe("![città 100%](attachments/città%20100%25.jpg)");
  });
});

describe("embeds, ![[file]]", () => {
  const FILES = [
    "projects/attachments/seedlings.png",
    "journal/attachments/seedlings.png",
    "projects/attachments/seed list.txt",
    "photos/Hills.JPG",
    "photos/2026/Hills.JPG",
    "projects/plan.pdf",
    "plan.pdf",
  ];

  test("the only file with that name, by name or by path", () => {
    expect(resolveEmbed("seed list.txt", "Welcome", FILES)).toEqual({ path: "projects/attachments/seed list.txt", exists: true });
    expect(resolveEmbed("journal/attachments/seedlings.png", "projects/Plan", FILES).path).toBe("journal/attachments/seedlings.png");
    expect(resolveEmbed("/attachments/seed list.txt", "Welcome", FILES).path).toBe("projects/attachments/seed list.txt");
    expect(resolveEmbed("hills.jpg", "Welcome", FILES).path).toBe("photos/Hills.JPG");
  });

  test("a shared name prefers the note's folder, then its attachments folder, then the top", () => {
    expect(resolveEmbed("seedlings.png", "projects/Plan", FILES).path).toBe("projects/attachments/seedlings.png");
    expect(resolveEmbed("seedlings.png", "journal/2026-11-25", FILES).path).toBe("journal/attachments/seedlings.png");
    expect(resolveEmbed("plan.pdf", "projects/Plan", FILES).path).toBe("projects/plan.pdf");
    expect(resolveEmbed("plan.pdf", "Welcome", FILES).path).toBe("plan.pdf");
    expect(resolveEmbed("Hills.JPG", "photos/2026/Trip", FILES).path).toBe("photos/2026/Hills.JPG");
    expect(resolveEmbed("Hills.JPG", "Welcome", FILES).path).toBe("photos/Hills.JPG");
  });

  test("a missing file keeps the path as written; never a note", () => {
    expect(resolveEmbed("gone.png", "projects/Plan", FILES)).toEqual({ path: "gone.png", exists: false });
    expect(resolveEmbed("old/seedlings.png", "projects/Plan", FILES)).toEqual({ path: "old/seedlings.png", exists: false });
    expect(resolveEmbed("seedlings", "projects/Plan", FILES).exists).toBe(false);
  });
});

describe("wikilinks to files, [[report.pdf]]", () => {
  const FILES = ["projects/attachments/seedlings.png", "journal/attachments/seedlings.png", "docs/report.pdf", "README", "v1.2"];

  test("a target with an extension reaches the file of that name, found as an embed finds it", () => {
    expect(resolveWikilinkFile("report.pdf", "Welcome", FILES)).toBe("docs/report.pdf");
    expect(resolveWikilinkFile("docs/report.pdf", "Welcome", FILES)).toBe("docs/report.pdf");
    expect(resolveWikilinkFile("Report.PDF", "Welcome", FILES)).toBe("docs/report.pdf");
    expect(resolveWikilinkFile("seedlings.png", "journal/2026-11-25", FILES)).toBe("journal/attachments/seedlings.png");
    expect(resolveWikilinkFile(" report.pdf#page=2 ", "Welcome", FILES)).toBe("docs/report.pdf");
    expect(resolveWikilinkFile("v1.2", "Welcome", FILES)).toBe("v1.2");
  });

  test("otherwise null, a link to a note: no extension, no such file, or a note named with .md", () => {
    for (const t of ["README", "gone.pdf", "Mr. Smith", "report", ".pdf", "report.pdf.md", "Ideas.md"]) {
      expect(resolveWikilinkFile(t, "Welcome", FILES)).toBeNull();
    }
  });
});
