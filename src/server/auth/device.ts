/** A short, human-readable description of a device from its User-Agent, for the sessions page. */
export function describeDevice(userAgent: string, installed: boolean): string {
  const browser = detect(userAgent, [
    [/Edg(e|A|iOS)?\//, "Edge"],
    [/OPR\/|Opera/, "Opera"],
    [/SamsungBrowser\//, "Samsung Internet"],
    [/Firefox\/|FxiOS\//, "Firefox"],
    [/Chrome\/|CriOS\//, "Chrome"],
    [/Safari\//, "Safari"],
  ]);
  const system = detect(userAgent, [
    [/iPhone/, "iPhone"],
    [/iPad/, "iPad"],
    [/Android/, "Android"],
    [/Windows/, "Windows"],
    [/CrOS/, "ChromeOS"],
    [/Macintosh|Mac OS X/, "macOS"],
    [/Linux/, "Linux"],
  ]);

  let label = browser && system ? `${browser} on ${system}` : browser || system || "Unknown device";
  if (installed) label += " (installed app)";
  return label;
}

function detect(userAgent: string, rules: [RegExp, string][]): string | null {
  for (const [pattern, name] of rules) {
    if (pattern.test(userAgent)) return name;
  }
  return null;
}
