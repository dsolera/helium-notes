import { describe, expect, test } from "bun:test";
import { clientAddress, formatIp, inRange, parseIp, parseRange, parseTrustedProxies } from "./net";

describe("parsing", () => {
  test.each([
    ["192.168.1.10", "192.168.1.10"],
    ["::1", "0:0:0:0:0:0:0:1"],
    ["2001:db8::8a2e:370:7334", "2001:db8:0:0:0:8a2e:370:7334"],
    ["::ffff:172.18.0.5", "172.18.0.5"],
    ["fe80::1%eth0", "fe80:0:0:0:0:0:0:1"],
    ["::", "0:0:0:0:0:0:0:0"],
  ])("%s", (text, expected) => {
    expect(formatIp(parseIp(text)!)).toBe(expected);
  });

  test.each(["", "256.1.1.1", "1.2.3", "1:2:3:4:5:6:7:8:9", "1::2::3", "example.com", "12345::1"])(
    "rejects %p",
    (text) => {
      expect(parseIp(text)).toBeNull();
    },
  );

  test("ranges", () => {
    const docker = parseRange("172.16.0.0/12")!;
    expect(inRange(parseIp("172.18.0.5")!, docker)).toBe(true);
    expect(inRange(parseIp("172.32.0.1")!, docker)).toBe(false);
    expect(inRange(parseIp("::ffff:172.18.0.5")!, docker)).toBe(true);
    expect(inRange(parseIp("fd00::1")!, parseRange("fd00::/8")!)).toBe(true);
    expect(inRange(parseIp("fe00::1")!, parseRange("fd00::/8")!)).toBe(false);
    expect(inRange(parseIp("10.0.0.1")!, parseRange("fd00::/8")!)).toBe(false);
    expect(inRange(parseIp("10.1.2.3")!, parseRange("::ffff:10.0.0.0/104")!)).toBe(true);
    expect(inRange(parseIp("8.8.8.8")!, parseRange("0.0.0.0/0")!)).toBe(true);
    expect(parseRange("10.0.0.0/33")).toBeNull();
    expect(parseRange("10.0.0.0/8/1")).toBeNull();
  });

  test("MARKLING_TRUSTED_PROXIES accepts commas and spaces and rejects garbage", () => {
    expect(parseTrustedProxies(undefined)).toEqual([]);
    expect(parseTrustedProxies("  ")).toEqual([]);
    expect(parseTrustedProxies("172.16.0.0/12, 192.168.1.2 ::1").map((r) => r.text)).toEqual([
      "172.16.0.0/12",
      "192.168.1.2",
      "::1",
    ]);
    expect(() => parseTrustedProxies("172.16.0.0/12,proxy.lan")).toThrow("proxy.lan");
  });
});

describe("client address", () => {
  const trusted = parseTrustedProxies("172.16.0.0/12, 10.0.0.2");

  test("without trusted proxies, X-Forwarded-For is ignored", () => {
    expect(clientAddress("172.18.0.5", "203.0.113.7", [])).toBe("172.18.0.5");
  });

  test("from an untrusted peer, X-Forwarded-For is ignored", () => {
    expect(clientAddress("198.51.100.1", "203.0.113.7", trusted)).toBe("198.51.100.1");
  });

  test("from a trusted proxy, the client is the rightmost untrusted hop", () => {
    expect(clientAddress("172.18.0.5", "203.0.113.7", trusted)).toBe("203.0.113.7");
    // A forged leftmost entry does not help an attacker.
    expect(clientAddress("172.18.0.5", "1.1.1.1, 203.0.113.7", trusted)).toBe("203.0.113.7");
    // Chained trusted proxies are skipped.
    expect(clientAddress("172.18.0.5", "203.0.113.7, 10.0.0.2", trusted)).toBe("203.0.113.7");
    expect(clientAddress("::ffff:172.18.0.5", "[2001:db8::1]:4711", trusted)).toBe("2001:db8:0:0:0:0:0:1");
    expect(clientAddress("172.18.0.5", "203.0.113.7:51000", trusted)).toBe("203.0.113.7");
  });

  test("from a trusted proxy without the header, or with only trusted hops", () => {
    expect(clientAddress("172.18.0.5", null, trusted)).toBe("172.18.0.5");
    expect(clientAddress("172.18.0.5", "10.0.0.2", trusted)).toBe("10.0.0.2");
  });
});
