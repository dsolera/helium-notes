/**
 * Says in the server's log when Helium Notes was slow, to tell the server's own delays (a sleeping
 * disk, a busy machine) from the network's: a request that took long, and the server's one thread
 * held up, when requests wait before they are even seen. Paths only, never their queries.
 */
import { createMiddleware } from "hono/factory";

/** How long is worth a line. */
export const SLOW_MS = 2000;
const CHECK_MS = 1000;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Logs when a timer due every second comes late by SLOW_MS: something held the thread. Answers how to stop. */
export function watchStalls(log: (message: string) => void, now: () => number = () => performance.now(), every = CHECK_MS): () => void {
  let last = now();
  const timer = setInterval(() => {
    const late = now() - last - every;
    last = now();
    if (late >= SLOW_MS) log(`Slow: the server was held up for ${seconds(late)}`);
  }, every);
  timer.unref();
  return () => clearInterval(timer);
}

/** Paths that may well take long: files up and down, and what waits for another server. */
const LONG = /^\/api\/(import|export|attachment|file|shares?|mcp|v1\/files)(\/|$)/;

/** Logs an API request that took SLOW_MS or more to be answered. */
export function slowRequests(log: (message: string) => void, now: () => number = () => performance.now()) {
  return createMiddleware(async (c, next) => {
    const start = now();
    await next();
    const took = now() - start;
    if (took >= SLOW_MS && !LONG.test(c.req.path)) log(`Slow: ${c.req.method} ${c.req.path.split("/").slice(0, 4).join("/")} took ${seconds(took)}`);
  });
}
