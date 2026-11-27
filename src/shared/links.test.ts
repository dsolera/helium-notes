import { describe, expect, test } from "bun:test";
import { attachmentMarkdown, isImageName, resolveRelative } from "./links";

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
