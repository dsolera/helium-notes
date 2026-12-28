import { expect, test } from "bun:test";
import { isZipFile } from "./import-view";
import { freeName, inTurn, isNoteFile, noteNameFromFile, noteText } from "./note-drop";

test("Markdown files are notes, whatever the case of .md", () => {
  expect(isNoteFile(new File(["x"], "Ideas.md"))).toBe(true);
  expect(isNoteFile(new File(["x"], "README.MD"))).toBe(true);
  expect(isNoteFile(new File(["x"], "photo.jpg"))).toBe(false);
  expect(isNoteFile(new File(["x"], "notes.markdown"))).toBe(false);
});

test("the note's name is the file's, without .md, folders, leading dots or spaces at the ends", () => {
  expect(noteNameFromFile("Garden plan.md")).toBe("Garden plan");
  expect(noteNameFromFile("README.MD")).toBe("README");
  expect(noteNameFromFile("a/b\\c.md")).toBe("a-b-c");
  expect(noteNameFromFile("What now?!.md")).toBe("What now!");
  expect(noteNameFromFile("[Draft] Plan #2: at 10:30.md")).toBe("Draft Plan 2 at 10-30");
  expect(noteNameFromFile("..hidden .md")).toBe("hidden");
  expect(noteNameFromFile(" Spaced .md")).toBe("Spaced");
  expect(noteNameFromFile(".md")).toBe("");
});

test("the text loses a byte order mark and gets LF line endings", () => {
  expect(noteText("﻿# Title\r\n\r\nText\rmore\n")).toBe("# Title\n\nText\nmore\n");
  expect(noteText("plain\n")).toBe("plain\n");
});

test("a name taken in the folder, in any case, gets the first free number", () => {
  const taken = new Set(["work/ideas", "work/ideas 2", "plan"]);
  expect(freeName("Ideas", "Work", taken)).toBe("Ideas 3");
  expect(freeName("Ideas", "", taken)).toBe("Ideas");
  expect(freeName("PLAN", "", taken)).toBe("PLAN 2");
  expect(freeName("Fresh", "Work", taken)).toBe("Fresh");
});

test("dialogs in turn: each starts when the one before calls next, then done", () => {
  const seen: string[] = [];
  const nexts: (() => void)[] = [];
  inTurn(
    ["a", "b"].map((name) => (next: () => void) => {
      seen.push(name);
      nexts.push(next);
    }),
    () => seen.push("done"),
  );
  expect(seen).toEqual(["a"]);
  nexts[0]!();
  expect(seen).toEqual(["a", "b"]);
  nexts[1]!();
  expect(seen).toEqual(["a", "b", "done"]);
  const empty: string[] = [];
  inTurn([], () => empty.push("done"));
  expect(empty).toEqual(["done"]);
});

test("ZIP files by their name or their type", () => {
  expect(isZipFile(new File(["x"], "Vault.ZIP"))).toBe(true);
  expect(isZipFile(new File(["x"], "download", { type: "application/x-zip-compressed" }))).toBe(true);
  expect(isZipFile(new File(["x"], "notes.md"))).toBe(false);
});
