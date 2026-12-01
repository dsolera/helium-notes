/** Files without a name of their own get a short one (Requirements: 29). */
import { expect, test } from "bun:test";
import { automaticName, isNameless } from "./attachment-names";

const at = new Date(2026, 11, 1, 9, 5, 42);

test("nameless files: none, or a generic word", () => {
  for (const name of ["", "image.png", "IMAGE.JPG", "file", "blob", "photo.jpeg", "Pasted image.png"]) expect(isNameless(name)).toBe(true);
  for (const name of ["Seedlings.png", "report.pdf", "PXL_20261201_143015123.MP.jpg", "IMG-20261201-WA0003.jpg", "image of the garden.png"]) {
    expect(isNameless(name)).toBe(false);
  }
});

test("the short name: kind, local date and time to the minute, extension", () => {
  expect(automaticName("image.png", "image/png", at)).toBe("img-20261201-0905.png");
  expect(automaticName("", "image/jpeg", at)).toBe("img-20261201-0905.jpg");
  expect(automaticName("blob", "image/svg+xml", at)).toBe("img-20261201-0905.svg");
  expect(automaticName("file", "application/pdf", at)).toBe("file-20261201-0905.pdf");
  expect(automaticName("", "", at)).toBe("file-20261201-0905.bin");
});
