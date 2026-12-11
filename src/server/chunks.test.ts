import { describe, expect, test } from "bun:test";
import { bundledAppRoutes } from "./chunks";

const files = [
  new File(["console.log(1)"], "chunk-abc123.js", { type: "text/javascript;charset=utf-8" }),
  new File(["a{}"], "chunk-def456.css", { type: "text/css;charset=utf-8" }),
  new File(["{}"], "chunk-abc123.js.map", { type: "application/json" }),
  new File(["<!doctype html>"], "index-p4g3h4sh.html", { type: "text/html;charset=utf-8" }),
  new File(["x"], "other.txt"),
];
const get = (path: string, headers: Record<string, string> = {}) => {
  const routes = bundledAppRoutes(files)!;
  return routes[path]!(new Request(`http://x${path}`, { headers }));
};

describe("bundledAppRoutes", () => {
  test("one route for each bundled script and style, and the page for every other path", () => {
    expect(Object.keys(bundledAppRoutes(files)!).sort()).toEqual(["/*", "/chunk-abc123.js", "/chunk-def456.css"]);
  });

  test("a chunk has its bytes, its type and a year of immutable caching", async () => {
    const res = get("/chunk-abc123.js");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-type")).toBe("text/javascript;charset=utf-8");
    expect(await res.text()).toBe("console.log(1)");
  });

  test("the page is never served from a cache without asking, so a new release shows at once", async () => {
    const res = get("/*");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("etag")).toBe('"p4g3h4sh"');
    expect(await res.text()).toBe("<!doctype html>");
  });

  test("the page answers 304 to its own ETag", async () => {
    const res = get("/*", { "if-none-match": '"p4g3h4sh"' });
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
  });

  test("none outside a compiled build", () => {
    expect(bundledAppRoutes()).toBeNull();
  });
});
