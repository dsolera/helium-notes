import { expect, test } from "bun:test";
import { folderOptions, matchFolders } from "./folder-suggest";

const options = folderOptions(["Home", "work/clients/acme/Plan", "work/Todo", "work/clients/Index", "projects/Garden", "Journal/2026-12-02"]);

test("every folder and the ones above them, with their notes (those under them too), by name", () => {
  expect(options).toEqual([
    { folder: "Journal", detail: "1 note" },
    { folder: "projects", detail: "1 note" },
    { folder: "work", detail: "3 notes" },
    { folder: "work/clients", detail: "2 notes" },
    { folder: "work/clients/acme", detail: "1 note" },
  ]);
});

test("matches: the start first, then the start of a level, then anywhere; ignoring case", () => {
  const found = (typed: string) => matchFolders(options, typed).map((m) => m.folder);
  expect(found("")).toEqual(options.map((o) => o.folder));
  expect(found("W")).toEqual(["work", "work/clients", "work/clients/acme"]);
  expect(found("acme")).toEqual(["work/clients/acme"]);
  expect(found("o")).toEqual(["Journal", "projects", "work", "work/clients", "work/clients/acme"]);
  expect(found("/proj")).toEqual(["projects"]);
  expect(found("zzz")).toEqual([]);
  expect(matchFolders(options, "cli")[0]).toMatchObject({ folder: "work/clients", from: 5, to: 8 });
});

test("folders without notes (an empty shared folder) are suggested too, with those above them", () => {
  expect(folderOptions(["Family/Plan"], ["Family/Garden", "Shared/Anna garden"])).toEqual([
    { folder: "Family", detail: "1 note" },
    { folder: "Family/Garden", detail: "0 notes" },
    { folder: "Shared", detail: "0 notes" },
    { folder: "Shared/Anna garden", detail: "0 notes" },
  ]);
});
