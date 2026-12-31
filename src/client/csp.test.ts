import { describe, expect, test } from "bun:test";
import { PLAYER_ORIGINS } from "../shared/video";

/** The app page's Content Security Policy, in its meta tag (index.html). */
const html = await Bun.file(new URL("./index.html", import.meta.url)).text();
const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html);
const directives = new Map(
  (meta?.[1] ?? "")
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .filter((parts) => parts[0])
    .map(([name, ...values]) => [name!, values]),
);

async function sha256(text: string): Promise<string> {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("base64");
}

describe("the app page's Content Security Policy", () => {
  test("is a meta tag before any script", () => {
    expect(meta).not.toBeNull();
    expect(meta!.index).toBeLessThan(html.indexOf("<script"));
  });

  test("allows each inline script by its hash", async () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(directives.get("script-src")).toContain(`'sha256-${await sha256(script)}'`);
  });

  test("runs no script that is not the app's own", () => {
    const scripts = directives.get("script-src")!;
    for (const value of scripts) expect(value === "'self'" || /^'sha256-[A-Za-z0-9+/]+=*'$/.test(value)).toBe(true);
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'none'"]);
    // The video players a tap loads, and nothing else (Requirements: 68).
    expect(directives.get("frame-src")).toEqual(Object.values(PLAYER_ORIGINS));
    expect(Object.values(PLAYER_ORIGINS)).toEqual(["https://www.youtube-nocookie.com", "https://player.vimeo.com"]);
    expect(directives.get("form-action")).toEqual(["'self'"]);
  });
});
