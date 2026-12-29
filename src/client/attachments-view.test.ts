import { expect, test } from "bun:test";
import { canUpload, sameExtension } from "./attachments-view";

test("a missing file is uploaded from one of its type, in any case; .jpeg is .jpg", () => {
  expect(sameExtension("IMG_2041.PNG", "route.png")).toBe(true);
  expect(sameExtension("photo.jpeg", "photo.JPG")).toBe(true);
  expect(sameExtension("photo.heic", "photo.jpg")).toBe(false);
  expect(sameExtension("backup.gz", "backup.tar.gz")).toBe(false);
  expect(sameExtension("photo", "photo.jpg")).toBe(false);
});

test("not offered for a missing note", () => {
  expect(canUpload("route.png")).toBe(true);
  expect(canUpload("Old plan")).toBe(false);
  expect(canUpload("Old plan.md")).toBe(false);
});
