/** An IP address or CIDR range, such as `192.168.1.10`, `172.16.0.0/12` or `fd00::/8`. */
export interface IpRange {
  text: string;
  bytes: Uint8Array;
  prefix: number;
}

/** Parses an IPv4 or IPv6 address. IPv4-mapped IPv6 addresses (`::ffff:1.2.3.4`) become IPv4. */
export function parseIp(text: string): Uint8Array | null {
  const v4 = parseIpv4(text);
  if (v4) return v4;
  const v6 = parseIpv6(text);
  if (!v6) return null;
  const mapped = v6.slice(0, 10).every((b) => b === 0) && v6[10] === 0xff && v6[11] === 0xff;
  return mapped ? v6.slice(12) : v6;
}

export function formatIp(bytes: Uint8Array): string {
  if (bytes.length === 4) return bytes.join(".");
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i]! << 8) | bytes[i + 1]!).toString(16));
  return groups.join(":");
}

export function parseRange(text: string): IpRange | null {
  const [address = "", prefixText, extra] = text.trim().split("/");
  if (extra !== undefined) return null;
  const bytes = parseIp(address);
  if (!bytes) return null;
  const bits = bytes.length * 8;
  let prefix = bits;
  if (prefixText !== undefined) {
    if (!/^\d{1,3}$/.test(prefixText)) return null;
    prefix = Number(prefixText);
    // A range written as IPv4-mapped IPv6 (::ffff:10.0.0.0/104) applies to the IPv4 part.
    if (address.includes(":") && bytes.length === 4) prefix -= 96;
    if (prefix < 0 || prefix > bits) return null;
  }
  return { text: text.trim(), bytes, prefix };
}

export function inRange(ip: Uint8Array, range: IpRange): boolean {
  if (ip.length !== range.bytes.length) return false;
  let bits = range.prefix;
  for (let i = 0; bits > 0; i++, bits -= 8) {
    const mask = bits >= 8 ? 0xff : (0xff << (8 - bits)) & 0xff;
    if ((ip[i]! & mask) !== (range.bytes[i]! & mask)) return false;
  }
  return true;
}

/** Parses MARKLING_TRUSTED_PROXIES: addresses or CIDR ranges separated by commas or spaces. */
export function parseTrustedProxies(value: string | undefined): IpRange[] {
  if (!value?.trim()) return [];
  return value
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((entry) => {
      const range = parseRange(entry);
      if (!range) throw new Error(`Invalid address or range in MARKLING_TRUSTED_PROXIES: "${entry}"`);
      return range;
    });
}

/**
 * The address of the client that made a request, used to rate-limit login attempts.
 *
 * X-Forwarded-For is only honored when the request comes straight from a trusted proxy;
 * otherwise anyone could pick their own address with it. The header is read from right to left,
 * skipping trusted proxies: the first address not trusted is the client.
 */
export function clientAddress(
  peer: string | undefined,
  forwardedFor: string | null | undefined,
  trusted: IpRange[],
): string | undefined {
  if (!peer) return undefined;
  const peerIp = parseIp(peer);
  if (!peerIp) return peer;
  if (!forwardedFor || !isTrusted(peerIp, trusted)) return formatIp(peerIp);

  const hops = forwardedFor
    .split(",")
    .map((h) => stripPort(h.trim()))
    .filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    const ip = parseIp(hops[i]!);
    if (!ip) return hops[i]; // Not an address: whoever sent it is not a trusted proxy.
    if (!isTrusted(ip, trusted) || i === 0) return formatIp(ip);
  }
  return formatIp(peerIp);
}

function isTrusted(ip: Uint8Array, trusted: IpRange[]): boolean {
  return trusted.some((range) => inRange(ip, range));
}

/** Some proxies add a port: `1.2.3.4:5678` or `[2001:db8::1]:5678`. */
function stripPort(hop: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(hop);
  if (bracketed) return bracketed[1]!;
  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(hop);
  return v4WithPort ? v4WithPort[1]! : hop;
}

function parseIpv4(text: string): Uint8Array | null {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return null;
  const parts = text.split(".").map(Number);
  if (parts.some((p) => p > 255)) return null;
  return Uint8Array.from(parts);
}

function parseIpv6(input: string): Uint8Array | null {
  let text = input;
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  if (!text.includes(":")) return null;

  // An embedded IPv4 tail (::ffff:1.2.3.4) becomes two hex groups.
  if (text.includes(".")) {
    const last = text.lastIndexOf(":");
    const v4 = parseIpv4(text.slice(last + 1));
    if (!v4) return null;
    text = `${text.slice(0, last + 1)}${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}`;
  }

  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(":") : []) : null;

  let groups: string[];
  if (tail === null) {
    if (head.length !== 8) return null;
    groups = head;
  } else {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  }

  const bytes = new Uint8Array(16);
  for (const [i, group] of groups.entries()) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
    const value = parseInt(group, 16);
    bytes[i * 2] = value >> 8;
    bytes[i * 2 + 1] = value & 0xff;
  }
  return bytes;
}
