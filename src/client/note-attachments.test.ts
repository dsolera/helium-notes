import { describe, expect, test } from "bun:test";
import { fileLabel, splitAttachments } from "./note-attachments";

describe("splitAttachments", () => {
  const files = [
    { path: "projects/attachments/seedlings.png", usedIn: [{ path: "projects/Garden plan" }] },
    { path: "projects/attachments/seed-list.txt", usedIn: [{ path: "Markdown showcase" }, { path: "projects/Garden plan" }] },
    { path: "attachments/hills.png", usedIn: [{ path: "Welcome" }] },
    { path: "projects/attachments/garden-layout.svg", usedIn: [{ path: "projects/Garden plan" }] },
  ];

  test("only the files no other note uses are its own, sorted; the others are counted", () => {
    expect(splitAttachments(files, "projects/Garden plan")).toEqual({
      own: ["projects/attachments/garden-layout.svg", "projects/attachments/seedlings.png"],
      shared: 1,
    });
  });

  test("a note using no file", () => {
    expect(splitAttachments(files, "Nothing")).toEqual({ own: [], shared: 0 });
  });
});

describe("fileLabel", () => {
  test("the folder only when it is not the attachments folder next to the note", () => {
    expect(fileLabel("projects/attachments/seedlings.png", "projects/Garden plan")).toEqual({ name: "seedlings.png", folder: "" });
    expect(fileLabel("attachments/hills.png", "Welcome")).toEqual({ name: "hills.png", folder: "" });
    expect(fileLabel("Projects/Attachments/seedlings.png", "Projects/Garden plan")).toEqual({ name: "seedlings.png", folder: "" });
    expect(fileLabel("Projects/Attachments/seedlings.png", "Garden plan")).toEqual({ name: "seedlings.png", folder: "Projects/Attachments" });
    expect(fileLabel("photos/tray.png", "projects/Garden plan")).toEqual({ name: "tray.png", folder: "photos" });
    expect(fileLabel("tray.png", "projects/Garden plan")).toEqual({ name: "tray.png", folder: "top of the notes folder" });
  });
});
