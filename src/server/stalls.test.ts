/** The log's lines about a slow server (stalls.ts). */
import { expect, test } from "bun:test";
import { Hono } from "hono";
import { slowRequests, watchStalls } from "./stalls";

test("a request that takes long is logged by its path, without its query; quick ones and files are not", async () => {
  const lines: string[] = [];
  let time = 0;
  const app = new Hono();
  app.use(slowRequests((l) => lines.push(l), () => time));
  app.get("/api/*", (c) => {
    time += Number(c.req.query("ms"));
    return c.text("ok");
  });
  for (const path of ["/api/auth/status?ms=6240", "/api/note?ms=1999&path=Secret", "/api/note?ms=2000&path=Secret", "/api/export?ms=9000", "/api/v1/notes/Secret/Plan?ms=3000"]) await app.request(path);
  expect(lines).toEqual(["Slow: GET /api/auth/status took 6.2 s", "Slow: GET /api/note took 2.0 s", "Slow: GET /api/v1/notes took 3.0 s"]);
});

test("the thread held up is logged once it goes on", async () => {
  const lines: string[] = [];
  let time = 0;
  const stop = watchStalls((l) => lines.push(l), () => time, 5);
  time = 5005;
  await Bun.sleep(30);
  stop();
  expect(lines).toEqual(["Slow: the server was held up for 5.0 s"]);
});
