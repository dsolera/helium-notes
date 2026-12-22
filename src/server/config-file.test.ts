import { expect, test } from "bun:test";
import { MAP_CHOICES } from "../shared/config-options";
import { ConfigEditError, editConfig } from "./config-file";
import { DEFAULT_CONFIG, parseConfig } from "./settings";

const OSM = MAP_CHOICES[1]!.url;

test("the first config.yaml has only the header changed from before, and sets nothing", () => {
  expect(DEFAULT_CONFIG).toStartWith("# Helium Notes configuration.");
  expect(DEFAULT_CONFIG).toContain('#journal:\n#  folder: Journal\n\n# Files and folders');
  expect(DEFAULT_CONFIG).toContain('#notifications:\n#  time: "07:30"\n#  remind: 10\n\n# Agent access');
  // Both notification options in one example, as for history.
  expect(DEFAULT_CONFIG.match(/^#notifications:/gm)).toHaveLength(1);
  expect(DEFAULT_CONFIG).toContain("#rest:\n#  enabled: true\n\n# Shared folders");
  expect(DEFAULT_CONFIG).toContain("#instance:\n#  name: Davide's notes\n\n# Diagrams");
  expect(DEFAULT_CONFIG).toContain("#mermaid:\n#  enabled: true\n\n# Math");
  expect(DEFAULT_CONFIG).toContain("#math:\n#  enabled: true\n\n# History");
  // Both history options in one example: uncommented, `history:` is there once.
  expect(DEFAULT_CONFIG).toContain("#history:\n#  interval: 10\n#  max-age: 365\n\n# The bin");
  expect(DEFAULT_CONFIG.match(/^#history:/gm)).toHaveLength(1);
  expect(DEFAULT_CONFIG).toContain("#bin:\n#  keep-days: 30\n\n# Storage limit");
  expect(DEFAULT_CONFIG).toContain("#storage:\n#  limit: 20 GB\n\n# Demo");
  expect(DEFAULT_CONFIG).toEndWith("#demo:\n#  enabled: true\n");
  const { error, options } = parseConfig(DEFAULT_CONFIG);
  expect(error).toBeNull();
  expect(Object.values(options).every((o) => !o.set && !o.invalid)).toBe(true);
});

test("an option missing goes under its commented-out example, the rest of the file unchanged", () => {
  const out = editConfig(DEFAULT_CONFIG, { "journal.folder": "Diary/Daily" }, []);
  expect(out).toBe(DEFAULT_CONFIG.replace("#  folder: Journal\n", "#  folder: Journal\njournal:\n  folder: Diary/Daily\n"));
  expect(parseConfig(out).options["journal.folder"]).toEqual({ set: true, value: "Diary/Daily", invalid: null });
});

test("each option set in the first config.yaml reads back, and back to the default gives the file again", () => {
  const set = { "journal.folder": "Journal", ignore: ["@eaDir", "*.tmp"], maps: OSM, "notifications.time": "07:30", "notifications.remind": 10, "mcp.enabled": true, "rest.enabled": true, "mermaid.enabled": true };
  const out = editConfig(DEFAULT_CONFIG, set, []);
  const { options } = parseConfig(out);
  expect(options.ignore.value).toEqual(["@eaDir", "*.tmp"]);
  expect(options.maps.value).toBe(OSM);
  expect(options["notifications.time"].value).toBe("07:30");
  expect(options["notifications.remind"].value).toBe(10);
  expect(out).toContain('#  remind: 10\nnotifications:\n  time: "07:30"\n  remind: 10\n');
  expect(out).toContain('#maps: "https://maps.apple.com/?ll={lat},{lon}&q={lat},{lon}"\nmaps: "' + OSM + '"\n');
  expect(out).toContain('ignore:\n  - "@eaDir"\n  - "*.tmp"\n');
  expect(out).toContain("#mcp:\n#  enabled: true\nmcp:\n  enabled: true\n");
  expect(options["rest.enabled"].value).toBe(true);
  expect(out).toContain("#mermaid:\n#  enabled: true\nmermaid:\n  enabled: true\n");
  expect(options["mermaid.enabled"].value).toBe(true);
  expect(editConfig(out, {}, ["journal.folder", "ignore", "maps", "notifications.time", "notifications.remind", "mcp.enabled", "rest.enabled", "mermaid.enabled"])).toBe(DEFAULT_CONFIG);
});

test("history and bin: numbers written plain, the two history options under one key, back to the file again", () => {
  const out = editConfig(DEFAULT_CONFIG, { "history.interval": 15, "history.max-age": 400, "bin.keep-days": 60 }, []);
  expect(out).toContain("#history:\n#  interval: 10\n#  max-age: 365\nhistory:\n  interval: 15\n  max-age: 400\n");
  expect(out).toContain("#bin:\n#  keep-days: 30\nbin:\n  keep-days: 60\n");
  const { options } = parseConfig(out);
  expect([options["history.interval"].value, options["history.max-age"].value, options["bin.keep-days"].value]).toEqual([15, 400, 60]);
  // One at a time, the other already there.
  const one = editConfig(editConfig(DEFAULT_CONFIG, { "history.max-age": 400 }, []), { "history.interval": 15 }, []);
  expect(parseConfig(one).options["history.interval"].value).toBe(15);
  expect(editConfig(out, {}, ["history.interval", "history.max-age", "bin.keep-days"])).toBe(DEFAULT_CONFIG);
  expect(editConfig(one, {}, ["history.max-age"])).toContain("history:\n  interval: 15\n");
});

test("a value already there is replaced in place, keeping the comment after it", () => {
  const text = "# mine\njournal:\n  folder: Diary   # where I write\n\nmaps: 'http://x/{lat}/{lon}' # old\n";
  const out = editConfig(text, { "journal.folder": "Days", maps: OSM }, []);
  expect(out).toBe(`# mine\njournal:\n  folder: Days   # where I write\n\nmaps: "${OSM}" # old\n`);
});

test("the time is written in quotes, off too, and names that YAML would read otherwise are quoted", () => {
  expect(editConfig("notifications:\n  time: 7:30\n", { "notifications.time": "off" }, [])).toBe('notifications:\n  time: "off"\n');
  expect(parseConfig(editConfig("", { "journal.folder": "2026" }, [])).options["journal.folder"].value).toBe("2026");
  expect(editConfig("", { "journal.folder": "Yes" }, [])).toContain('  folder: "Yes"\n');
  expect(editConfig("", { ignore: [] }, [])).toContain("\nignore: []\n");
});

test("a file without the examples gets the explanation and examples at the end", () => {
  const out = editConfig("journal:\n  folder: Diary\n", { "notifications.time": "06:00" }, []);
  expect(out).toStartWith("journal:\n  folder: Diary\n\n# Notifications of tasks due,");
  expect(out).toEndWith('#notifications:\n#  time: "07:30"\n#  remind: 10\nnotifications:\n  time: "06:00"\n');
});

test("back to the default, without its example in the file, comments the option out; set again, it goes under it", () => {
  const out = editConfig("ignore:\n  - a\n  - b\nmaps: x\n", {}, ["ignore"]);
  expect(out).toBe("#ignore:\n#  - a\n#  - b\nmaps: x\n");
  expect(editConfig(out, { ignore: ["c"] }, [])).toBe('#ignore:\n#  - a\n#  - b\nignore:\n  - "c"\nmaps: x\n');
});

test("an option among others under the same key: only its line goes, or is added", () => {
  const text = "notifications:\n  sound: bell\n  time: \"07:00\"\n";
  expect(editConfig(text, {}, ["notifications.time"])).toBe("notifications:\n  sound: bell\n#  time: \"07:00\"\n");
  expect(editConfig("notifications:\n  sound: bell\n", { "notifications.time": "09:15" }, [])).toBe(
    'notifications:\n  sound: bell\n  time: "09:15"\n',
  );
});

test("empty keys and one-line mappings", () => {
  expect(editConfig("journal:\nmaps: x\n", { "journal.folder": "Diary" }, [])).toBe("journal:\n  folder: Diary\nmaps: x\n");
  expect(editConfig("journal:\n  folder:\n", { "journal.folder": "Diary" }, [])).toBe("journal:\n  folder: Diary\n");
  expect(editConfig('notifications: {time: "07:30"}\n', { "notifications.time": "08:30" }, [])).toBe('notifications: {time: "08:30"}\n');
  expect(() => editConfig("notifications: {sound: bell}\n", { "notifications.time": "08:30" }, [])).toThrow(ConfigEditError);
});

test("a file that is not valid YAML, or not options, is never changed", () => {
  for (const text of ["journal: [\n", "- a\n- b\n", "maps: x\nmaps: y\n"]) {
    expect(() => editConfig(text, { maps: OSM }, [])).toThrow(ConfigEditError);
  }
});

test("options Helium Notes does not know, and the last line without a line break, stay", () => {
  const out = editConfig("theme: dark\nmaps: x", { maps: OSM }, []);
  expect(out).toBe(`theme: dark\nmaps: "${OSM}"`);
  expect(editConfig("theme: dark", { "journal.folder": "Diary" }, [])).toStartWith("theme: dark\n\n# Journal:");
});

test("an example uncommented by hand goes back to being an example; a value of the page's own is taken out", () => {
  const byHand = DEFAULT_CONFIG.replace('#maps: "https://maps.apple', 'maps: "https://maps.apple');
  expect(editConfig(byHand, {}, ["maps"])).toBe(DEFAULT_CONFIG);
  const custom = editConfig(DEFAULT_CONFIG, { maps: "https://example.com/{lat}/{lon}" }, []);
  expect(editConfig(custom, {}, ["maps"])).toBe(DEFAULT_CONFIG);
});

test("notifications.remind: minutes from 0 to a day, or off", () => {
  const remind = (text: string) => parseConfig(`notifications:\n  remind: ${text}\n`).options["notifications.remind"];
  expect(remind("0")).toEqual({ set: true, value: 0, invalid: null });
  expect(remind("15").value).toBe(15);
  expect(remind("off").value).toBe("off");
  expect(remind("false").value).toBe("off");
  expect(remind("1441").invalid).not.toBeNull();
  expect(remind("1441").value).toBe(0);
  expect(remind("soon").invalid).not.toBeNull();
});
