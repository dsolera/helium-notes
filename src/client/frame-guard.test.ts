import { expect, test } from "bun:test";

test("the app refuses to start inside a frame, and starts at the top", async () => {
  const self = {} as Window;
  const g = globalThis as { window?: unknown; document?: unknown };
  g.window = { top: self, self };
  g.document = { getElementById: () => null };
  const { framed } = await import("./frame-guard");
  expect(framed({ top: self, self } as Window)).toBe(false);
  expect(framed({ top: {} as Window, self } as Window)).toBe(true);
  delete g.window;
  delete g.document;
});
