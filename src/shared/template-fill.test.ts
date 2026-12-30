import { expect, test } from "bun:test";
import { fillTemplate, fillTemplateAt, templateFolder } from "./template-fill";

test("placeholders filled the same in the app (offline) as on the server", () => {
  const now = new Date(2026, 11, 19, 9, 5);
  expect(fillTemplate("## {{title}}\n{{weekday}} {{date}} {{date+7}} {{time}} {{other}}", { title: "Plan", now })).toBe(
    "## Plan\nSaturday 2026-12-19 2026-12-26 09:05 {{other}}",
  );
  expect(fillTemplate("{{weekday}} {{date-1}}", { title: "", now, day: "2026-12-01" })).toBe("Tuesday 2026-11-30");
});

test("a template's folder: from a line of its own, with dates and times, never in the note", () => {
  const now = new Date(2026, 11, 19, 9, 5);
  const folder = (text: string) => templateFolder(text, now);
  expect(folder("{{folder: Work/Meetings}}\n# {{title}}\n")).toBe("Work/Meetings");
  expect(folder("# {{title}}\r\n  {{ folder : /Work/ }}  \r\nText")).toBe("Work");
  expect(folder("{{folder: Log/{{date}}}}")).toBe("Log/2026-12-19");
  expect(folder("{{folder: Log/{{ date+1 }} {{time}}/{{weekday}}}}")).toBe("Log/2026-12-20 09.05/Saturday");
  expect(folder("{{folder:}}")).toBe("");
  expect(folder("{{folder: A}}\n{{folder: B}}")).toBe("A");
  expect(folder("{{folder: {{title}}}}")).toBe("{{title}}");
  for (const none of ["", "# {{title}}", "In {{folder: A}} here", "{{folder: Log/{{date}}", "{{folder}}", "{{folder: A\n}}"]) expect(folder(none)).toBeNull();

  const fill = (text: string) => fillTemplate(text, { title: "Plan", now });
  expect(fill("{{folder: Log/{{date}}}}\n---\nstatus: new\n---\n# {{title}} {{time}}\n")).toBe("---\nstatus: new\n---\n# Plan 09:05\n");
  expect(fill("# {{title}}\r\n{{folder: A}}\r\n\r\nText\r\n{{folder: B}}")).toBe("# Plan\r\n\r\nText\r\n");
  expect(fill("In {{folder: A}} here")).toBe("In {{folder: A}} here");
});

test("the empty lines around a folder line go with it; one stays between two texts", () => {
  const fill = (text: string) => fillTemplate(text, { title: "Plan", now: new Date(2026, 11, 19, 9, 5) });
  expect(fill("\n{{folder: A}}\n\n \n# {{title}}\n\n")).toBe("# Plan\n\n");
  expect(fill("{{folder: A}}\n\n---\nstatus: new\n---\n")).toBe("---\nstatus: new\n---\n");
  expect(fill("One\n\n\n{{folder: A}}\n\nTwo\n")).toBe("One\n\nTwo\n");
  expect(fill("One\r\n\r\n{{folder: A}}\r\nTwo")).toBe("One\r\n\r\nTwo");
  expect(fill("One\n{{folder: A}}\nTwo\n")).toBe("One\nTwo\n");
  expect(fill("One\n\n{{folder: A}}\n\n{{folder: B}}\n\nTwo\n")).toBe("One\n\nTwo\n");
  expect(fill("One\n\n{{folder: A}}\n\n")).toBe("One\n");
  expect(fill("{{folder: A}}\n\n")).toBe("");
  expect(fill("\n\nOne\n\n\nTwo\n")).toBe("\n\nOne\n\n\nTwo\n");
});

test("the cursor's place: the first mark, none of them in the note", () => {
  const fill = (text: string) => fillTemplateAt(text, { title: "Plan [^] {{|}}", now: new Date(2026, 11, 19, 9, 5) });
  expect(fill("# {{date}}\n\n* {{|}}\n\nEnd\n")).toEqual({ content: "# 2026-12-19\n\n* \n\nEnd\n", cursor: { line: 2, column: 2 } });
  expect(fill("{{date}} {{ | }}x[^]y{{|}}")).toEqual({ content: "2026-12-19 xy", cursor: { line: 0, column: 11 } });
  expect(fill("A\r\n[^]\r\nB")).toEqual({ content: "A\r\n\r\nB", cursor: { line: 1, column: 0 } });
  // After the folder line and the empty lines with it are gone.
  expect(fill("{{folder: A}}\n\n{{|}}")).toEqual({ content: "", cursor: { line: 0, column: 0 } });
  // No mark in the template: a title that looks like one stays as it is.
  expect(fill("{{title}} [^1]")).toEqual({ content: "Plan [^] {{|}} [^1]", cursor: null });
  expect(fillTemplate("a{{|}}b", { title: "", now: new Date() })).toBe("ab");
});
