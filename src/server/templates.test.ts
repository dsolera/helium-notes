import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BLANK_TEMPLATE, fillTemplate, listTemplates, readDefaultTemplate, readTemplate } from "./templates";

const NOW = new Date(2026, 10, 27, 9, 5);

describe("filling a template", () => {
  const fill = (t: string) => fillTemplate(t, { title: "Plan", now: NOW });

  test("title, dates and time", () => {
    expect(fill("# {{title}}\n\n{{date}} {{ time }}\n[due: {{date+7}}] [since: {{date - 1}}]\n")).toBe(
      "# Plan\n\n2026-11-27 09:05\n[due: 2026-12-04] [since: 2026-11-26]\n",
    );
  });

  test("a given day: its dates and weekday; the time is still now", () => {
    expect(fillTemplate("{{weekday}} {{date}} {{date+1}} {{weekday+1}} {{time}}", { title: "x", now: NOW, day: "2026-02-28" })).toBe(
      "Saturday 2026-02-28 2026-03-01 {{weekday+1}} 09:05",
    );
    expect(fillTemplate("{{weekday}}", { title: "x", now: NOW })).toBe("Friday");
  });

  test("anything else stays as written", () => {
    expect(fill("{{name}} {{title+1}} {{ date+x }} {title}")).toBe("{{name}} {{title+1}} {{ date+x }} {title}");
  });

  test("tags are the template's own; {{tags}} is not a placeholder", () => {
    expect(fill("# {{title}}\n\n#inbox {{tags}}\n")).toBe("# Plan\n\n#inbox {{tags}}\n");
    expect(fill(BLANK_TEMPLATE)).toBe("## Plan\n\n");
  });
});

describe("files", () => {
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "markling-templates-"));
  });
  afterEach(() => rm(dataDir, { recursive: true, force: true }));

  test("no templates folder: none, and the built-in blank", async () => {
    expect(await listTemplates(dataDir)).toEqual([]);
    expect(await readTemplate(dataDir, "Meeting")).toBeNull();
    expect(await readDefaultTemplate(dataDir)).toBe(BLANK_TEMPLATE);
  });

  test("Default.md is the default template, listed with the others", async () => {
    await mkdir(join(dataDir, "templates"));
    await writeFile(join(dataDir, "templates", "Default.md"), "# {{title}}\n\n#inbox\n");
    await writeFile(join(dataDir, "templates", "Meeting.md"), "x");
    expect(await readDefaultTemplate(dataDir)).toBe("# {{title}}\n\n#inbox\n");
    expect(await listTemplates(dataDir)).toEqual(["Default", "Meeting"]);
  });

  test("templates by name; never hidden, nested or outside the folder", async () => {
    const dir = join(dataDir, "templates");
    await mkdir(join(dir, "sub"), { recursive: true });
    await writeFile(join(dir, "Meeting.md"), "# {{title}}\n");
    await writeFile(join(dir, "Daily journal.md"), "# {{date}}\n");
    await writeFile(join(dir, ".hidden.md"), "x");
    await writeFile(join(dir, "notes.txt"), "x");
    await writeFile(join(dir, "sub", "Nested.md"), "x");
    await writeFile(join(dataDir, "secret.md"), "secret");
    await symlink(join(dataDir, "secret.md"), join(dir, "Escape.md"));
    expect(await listTemplates(dataDir)).toEqual(["Daily journal", "Meeting"]); // Not symbolic links.
    expect(await readTemplate(dataDir, "Meeting")).toBe("# {{title}}\n");
    for (const name of ["Escape", ".hidden", "sub/Nested", "../secret", "", "Nowhere"]) expect(await readTemplate(dataDir, name)).toBeNull();
  });
});
