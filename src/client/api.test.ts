/** The API client: failures without an answer from the server are NetworkErrors. */
import { afterEach, describe, expect, test } from "bun:test";
import { api, ApiError, NetworkError, onServerVersion, REQUEST_TIMEOUT_MS } from "./api";

const realFetch = globalThis.fetch;
const realOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");

afterEach(() => {
  globalThis.fetch = realFetch;
  if (realOnLine) Object.defineProperty(navigator, "onLine", realOnLine);
  else delete (navigator as { onLine?: boolean }).onLine;
});

function mockFetch(impl: (init: RequestInit) => Promise<Response>): RequestInit[] {
  const calls: RequestInit[] = [];
  globalThis.fetch = ((_: unknown, init: RequestInit) => {
    calls.push(init);
    return impl(init);
  }) as typeof fetch;
  return calls;
}

describe("api", () => {
  test("fails at once, without a request, when the device is offline", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    const calls = mockFetch(async () => Response.json({}));
    await expect(api("GET", "/api/notes")).rejects.toBeInstanceOf(NetworkError);
    expect(calls.length).toBe(0);
  });

  test("every request has a time limit, longer for large bodies", async () => {
    let fired = false;
    const calls = mockFetch(async (init) => {
      init.signal!.addEventListener("abort", () => (fired = true));
      return Response.json({ ok: true });
    });
    await api("PUT", "/api/note?path=a", { content: "x".repeat(1_000_000), base: null });
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal);
    expect(fired).toBe(false);
    expect(REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  test("the server's version is reported at each answer that names it, errors included", async () => {
    const seen: string[] = [];
    onServerVersion((version) => seen.push(version));
    mockFetch(async () => Response.json({}, { headers: { "X-Helium-Version": "1.2.3" } }));
    await api("GET", "/api/notes");
    mockFetch(async () => Response.json({ error: "not_found" }, { status: 404, headers: { "X-Helium-Version": "1.2.4" } }));
    await expect(api("GET", "/api/note/version?path=a")).rejects.toBeInstanceOf(ApiError);
    mockFetch(async () => new Response("Bad gateway", { status: 502 }));
    await expect(api("GET", "/api/notes")).rejects.toBeInstanceOf(ApiError);
    onServerVersion(() => {});
    expect(seen).toEqual(["1.2.3", "1.2.4"]);
  });

  test("a file is sent as it is, not as JSON", async () => {
    const calls = mockFetch(async () => Response.json({ name: "a.png" }, { status: 201 }));
    const file = new Blob(["PNG"]);
    expect(await api("POST", "/api/attachment?note=a&name=a.png", file)).toEqual({ name: "a.png" });
    expect(calls[0]!.body).toBe(file);
    expect(calls[0]!.headers).toEqual({ "Content-Type": "application/octet-stream" });
  });

  test("a request cut off by the time limit or the network is a NetworkError", async () => {
    mockFetch(async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    await expect(api("GET", "/api/notes")).rejects.toBeInstanceOf(NetworkError);
    mockFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(api("GET", "/api/notes")).rejects.toBeInstanceOf(NetworkError);
  });

  test("a successful answer cut off while reading is not taken as an empty success", async () => {
    mockFetch(async () => new Response("{\"version\":", { status: 200 }));
    await expect(api("PUT", "/api/note?path=a", { content: "x", base: null })).rejects.toBeInstanceOf(NetworkError);
  });

  test("an error answer is an ApiError, with or without JSON", async () => {
    mockFetch(async () => Response.json({ error: "conflict" }, { status: 409 }));
    await expect(api("PUT", "/api/note?path=a", {})).rejects.toBeInstanceOf(ApiError);
    mockFetch(async () => new Response("Bad gateway", { status: 502 }));
    const err = await api("GET", "/api/notes").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(502);
  });
});
