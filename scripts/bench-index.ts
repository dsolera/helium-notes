/**
 * Index and search benchmark: generates a large notes folder, then times the first build, the
 * re-scans, searches and backlinks. Run in a throwaway container (it writes only to /tmp there):
 *
 *   docker compose run --rm helium-notes bun scripts/bench-index.ts [notes] [attachments]
 *
 * The folder is the same on every run (seeded random), so results can be compared over time.
 */
import { mkdir, rm, stat, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { NoteIndex, INDEX_FILE } from "../src/server/search-index";
import { parseQuery } from "../src/shared/query";
import { localDate } from "../src/shared/values";

const NOTES = Number(process.argv[2] ?? 5000);
const FILES = Number(process.argv[3] ?? Math.round(NOTES / 3));
const DIR = "/tmp/helium-notes-bench";
const NOTES_DIR = join(DIR, "notes");

// --- A seeded random generator, so every run builds the same folder. ------------------------
let seed = 42;
function random(): number {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
const between = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));

const WORDS = (
  "garden plan seed seedling tomato basil compost bed soil water rain sun shade path fence shed " +
  "project meeting notes summary weekly review idea draft budget invoice client report deadline " +
  "travel train hotel ticket museum walk mountain lake river city map photo camera bike route " +
  "recipe pasta sauce garlic onion oven bread flour sugar butter lemon cheese salad soup rice " +
  "book chapter author quote reading list library novel essay poem history science music film " +
  "house kitchen window door paint repair tools timber nail screw drill shelf table chair lamp " +
  "health doctor run swim sleep habit morning evening coffee tea friend family birthday gift call " +
  "code server database index search query test deploy bug feature release version branch merge"
).split(" ");
const NAMES = ["Anna", "Ben", "Carla", "Dario", "Elena", "Franco", "Giulia", "Hugo"];
const STATUSES = ["active", "waiting", "done", "someday", "planning"];
const TAGS = Array.from({ length: 120 }, (_, i) => (i < 20 ? pick(WORDS) : `tag${i}`));
const FOLDERS = [
  "",
  "Projects",
  "Projects/garden",
  "Projects/house",
  "Projects/Work/clients",
  "Work",
  "Work/meetings",
  "Recipes",
  "reading",
  "travel/2025",
  "travel/2026",
  "health",
  "archive/2024",
  "archive/2025/old",
];

function sentence(): string {
  const words = Array.from({ length: between(6, 18) }, () => pick(WORDS));
  words[0] = words[0]!.charAt(0).toUpperCase() + words[0]!.slice(1);
  return words.join(" ") + ".";
}

/** A due date within 60 days of today, either side. */
function due(): string {
  return localDate(new Date(), between(-60, 60));
}

// --- Generate the folder. --------------------------------------------------------------------
async function generate(): Promise<string[]> {
  await rm(DIR, { recursive: true, force: true });
  const paths: string[] = [];
  const journal = Math.round(NOTES * 0.25);
  for (let i = 0; i < journal; i++) paths.push(`Journal/${localDate(new Date(2026, 10, 26), -i)}`);
  while (paths.length < NOTES) {
    const folder = pick(FOLDERS);
    // Some names repeat in several folders, as "Ideas" does in the samples.
    const name = random() < 0.1 ? pick(["Ideas", "Plan", "Notes", "Todo", "Inbox"]) : `${pick(WORDS)} ${pick(WORDS)} ${paths.length}`;
    const path = folder ? `${folder}/${name}` : name;
    if (!paths.includes(path)) paths.push(path);
  }
  const files: string[] = [];
  for (let i = 0; i < FILES; i++) {
    const folder = pick(FOLDERS);
    files.push(`${folder ? folder + "/" : ""}Attachments/${pick(WORDS)}-${pick(WORDS)}-${i}.${pick(["png", "jpg", "pdf", "txt"])}`);
  }
  for (const f of files) {
    await mkdir(join(NOTES_DIR, f, ".."), { recursive: true });
    await writeFile(join(NOTES_DIR, f), "x");
  }
  for (const path of paths) {
    const lines: string[] = [`# ${path.slice(path.lastIndexOf("/") + 1)}`, ""];
    if (random() < 0.3) lines.push(`[status: ${pick(STATUSES)}]`, `[due: ${due()}]`, "");
    const blocks = between(3, 25);
    for (let b = 0; b < blocks; b++) {
      const r = random();
      if (r < 0.15) lines.push(`## ${sentence().slice(0, -1)}`);
      else if (r < 0.35) {
        for (let t = between(1, 6); t > 0; t--) {
          const d = random() < 0.5 ? ` [due: ${due()}]` : "";
          const w = random() < 0.2 ? ` [with: ${pick(NAMES)}]` : "";
          lines.push(`- [${random() < 0.3 ? "x" : " "}] ${sentence().slice(0, -1)}${d}${w}`);
        }
      } else if (r < 0.45) {
        for (let t = between(2, 6); t > 0; t--) lines.push(`- ${sentence()}`);
      } else if (r < 0.5) lines.push("```ts", "const index = search(query);", "```");
      else if (r < 0.55) lines.push(`![${sentence().slice(0, -1)}](${relative(path, pick(files))})`);
      else {
        let text = Array.from({ length: between(1, 5) }, sentence).join(" ");
        if (random() < 0.5) text += ` See [[${pick(paths).split("/").pop()}]].`;
        if (random() < 0.2) text += ` Also [[${pick(paths)}|this one]].`;
        if (random() < 0.4) text += ` #${pick(TAGS)}`;
        lines.push(text);
      }
      lines.push("");
    }
    lines.push(Array.from({ length: between(0, 3) }, () => `#${pick(TAGS)}`).join(" "));
    await mkdir(join(NOTES_DIR, path, ".."), { recursive: true });
    await writeFile(join(NOTES_DIR, path + ".md"), lines.join("\n") + "\n");
  }
  return paths;
}

/** A file's path relative to a note's folder. */
function relative(note: string, file: string): string {
  const from = note.split("/").slice(0, -1);
  const to = file.split("/");
  let i = 0;
  while (i < from.length && from[i] === to[i]) i++;
  return [...from.slice(i).map(() => ".."), ...to.slice(i)].join("/");
}

// --- Measure. --------------------------------------------------------------------------------
async function time<T>(fn: () => Promise<T> | T): Promise<[T, number]> {
  const start = performance.now();
  const result = await fn();
  return [result, performance.now() - start];
}

/** Median and slowest of `runs` calls, in ms. */
async function repeat(fn: () => unknown, runs = 20): Promise<string> {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) times.push((await time(fn))[1]);
  times.sort((a, b) => a - b);
  return `${times[Math.floor(runs / 2)]!.toFixed(1)} ms (max ${times.at(-1)!.toFixed(1)})`;
}

const [paths, generated] = await time(generate);
const size = (await Array.fromAsync(new Bun.Glob("**/*.md").scan(NOTES_DIR))).length;
console.log(`Generated ${size} notes and ${FILES} attachments in ${(generated / 1000).toFixed(1)} s`);

const [index, built] = await time(async () => {
  const i = new NoteIndex(DIR, { watch: false, rescanMs: 0, log: () => {} });
  await i.ready;
  return i;
});
const db = (await stat(join(DIR, INDEX_FILE))).size + ((await stat(join(DIR, INDEX_FILE + "-wal")).catch(() => null))?.size ?? 0);
console.log(`\nFirst build: ${(built / 1000).toFixed(2)} s, index ${(db / 1024 / 1024).toFixed(1)} MB`);
console.log(`Re-scan, nothing changed: ${await repeat(() => index.rescan(), 5)}`);
const [, changed] = await time(async () => {
  for (const p of paths.slice(0, 20)) await appendFile(join(NOTES_DIR, p + ".md"), `\n${sentence()}\n`);
  await index.rescan();
});
console.log(`Re-scan, 20 notes changed: ${changed.toFixed(1)} ms`);

console.log("\nSearch (median of 20, slowest):");
const queries = [
  "g",
  "ga",
  "gar",
  "garden",
  "garden plan",
  '"compost bed"',
  "#tag50",
  `#${TAGS[0]}`,
  "status:active",
  "due<today",
  "is:open",
  "is:open due<today+7",
  "is:task #tag50 garden",
  "is:broken",
  "is:unresolved",
  "is:open is:unresolved",
  "zzz",
];
for (const q of queries) {
  const terms = parseQuery(q);
  const r = index.search(terms);
  const bytes = JSON.stringify(r).length;
  const count = `${r.results.length}${r.more ? "+" : ""} notes, ${r.tasks.length}${r.moreTasks ? "+" : ""} tasks, ${r.files.length}${r.moreFiles ? "+" : ""} files`;
  console.log(`  ${q.padEnd(24)} ${(await repeat(() => index.search(terms))).padEnd(22)} ${count}, ${(bytes / 1024).toFixed(1)} KB`);
}

console.log("\nSorted for query widgets (median of 20, slowest):");
for (const [q, sort] of [["garden", "name"], ["garden", "modified"], [`#${TAGS[0]}`, "modified"]] as const) {
  const terms = parseQuery(q);
  const r = index.search(terms, 10, new Date(), sort);
  console.log(`  ${(q + " sort=" + sort).padEnd(24)} ${(await repeat(() => index.search(terms, 10, new Date(), sort))).padEnd(22)} ${r.results.length}${r.more ? "+" : ""} notes`);
}

console.log(`\nTag counts (Tags widget): ${await repeat(() => index.tagCounts())}  ${index.tagCounts().length} tags`);
console.log(`is:note sort=modified:   ${await repeat(() => index.search(parseQuery("is:note"), 10, new Date(), "modified"))}`);

console.log("\nBacklinks (median of 20, slowest):");
for (const p of ["Ideas", paths[NOTES - 1]!, paths[0]!]) {
  const target = index.allPaths().find((x) => x.endsWith(p)) ?? p;
  console.log(`  ${target.padEnd(40)} ${await repeat(() => index.backlinks(target))}  ${index.backlinks(target).length} notes`);
}
console.log(`\nMemory: ${(process.memoryUsage().rss / 1024 / 1024).toFixed(0)} MB`);
index.close();
if (!process.env.KEEP) await rm(DIR, { recursive: true, force: true });
