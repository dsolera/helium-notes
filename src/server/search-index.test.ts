import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseQuery } from "../shared/query";
import { deleteIndexFiles, INDEX_FILE, MARK_END, MARK_START, NoteIndex, QueryError, SCHEMA, SCHEMA_VERSION } from "./search-index";
import { copySamples } from "./test-samples";


let dataDir: string;
let notesDir: string;
const open: NoteIndex[] = [];

/** An index on the test data folder, without watcher or timer unless asked. */
function openIndex(options: ConstructorParameters<typeof NoteIndex>[1] = {}): NoteIndex {
  const index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {}, ...options });
  open.push(index);
  return index;
}

const search = (index: NoteIndex, q: string) => index.search(parseQuery(q)).results;
const paths = (index: NoteIndex, q: string) => search(index, q).map((r) => r.path);
const backlinks = (index: NoteIndex, path: string) => index.backlinks(path).map((b) => b.path);

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-index-"));
  notesDir = join(dataDir, "notes");
  await copySamples(notesDir);
  // Never indexed: dot files and folders, and symbolic links (also those leaving the folder).
  await mkdir(join(notesDir, ".git"));
  await writeFile(join(notesDir, ".git", "Hidden.md"), "zebracorn in git\n");
  await writeFile(join(notesDir, ".Hidden.md"), "zebracorn dot file\n");
  await writeFile(join(dataDir, "outside.md"), "zebracorn outside\n");
  await symlink(join(dataDir, "outside.md"), join(notesDir, "Escape.md"));
  await symlink(join(notesDir, "Welcome.md"), join(notesDir, "Alias.md"));
});

afterEach(() => {
  while (open.length) open.pop()!.close();
});

afterAll(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

test("the schema is pinned to its version: change one, change the other", () => {
  // An index of the version in its file is kept as it is. A schema change without a new version
  // would leave existing indexes without the change (tables or columns missing). When this
  // fails: bump SCHEMA_VERSION, then update both values here.
  const hash = new Bun.CryptoHasher("sha256").update(SCHEMA).digest("hex").slice(0, 16);
  expect({ version: SCHEMA_VERSION, hash }).toEqual({ version: 23, hash: "7e03b4a5b7b0c04a" });
});

test("the change number differs after a change, and only then", async () => {
  const index = openIndex();
  await index.ready;
  const first = index.changeNumber();
  await index.rescan();
  search(index, "garden");
  index.dueCounts("2026-12-02");
  expect(index.changeNumber()).toBe(first);
  const file = join(notesDir, "Change number.md");
  await writeFile(file, "One\n");
  await index.rescan();
  const second = index.changeNumber();
  expect(second).not.toBe(first);
  await writeFile(file, "One and two\n");
  await index.update("Change number", "One and two\n");
  const third = index.changeNumber();
  expect(third).not.toBe(second);
  await rm(file);
  await index.rescan();
  expect(index.changeNumber()).not.toBe(third);
  // Another start is another count.
  const again = openIndex();
  await again.ready;
  expect(again.changeNumber().split("-")[0]).not.toBe(first.split("-")[0]);
});

describe("building", () => {
  test("indexes every note, and nothing else", async () => {
    const index = openIndex();
    expect(index.indexing).toBe(true);
    await index.ready;
    expect(index.indexing).toBe(false);
    expect(index.allPaths()).toEqual([
      "Dashboard",
      "Home",
      "Journal/2026-11-24",
      "Journal/2026-11-25",
      "Markdown showcase",
      "Projects/Garden plan",
      "Projects/Ideas",
      "Recipes/Pasta al pomodoro",
      "Welcome",
      "Work/Ideas",
    ]);
    expect(search(index, "zebracorn")).toEqual([]);
  });

  test("is rebuilt when deleted, unreadable or of another version", async () => {
    let index = openIndex();
    await index.ready;
    index.close();
    open.pop();
    await writeFile(join(dataDir, INDEX_FILE), "not a database");
    await rm(join(dataDir, INDEX_FILE + "-wal"), { force: true });
    index = openIndex();
    await index.ready;
    expect(paths(index, "basil")).toContain("Recipes/Pasta al pomodoro");

    // Deleted while running: the next re-scan notices and rebuilds.
    await rm(join(dataDir, INDEX_FILE));
    await index.rescan();
    expect(paths(index, "basil")).toContain("Recipes/Pasta al pomodoro");
  });

  test("helium reindex: deleted while running, rebuilt at the next request", async () => {
    const index = openIndex();
    await index.ready;
    expect(deleteIndexFiles(dataDir)).toBe(true);
    expect(await Bun.file(join(dataDir, INDEX_FILE)).exists()).toBe(false);
    // The next search notices, starts over and says so while rebuilding.
    index.search(parseQuery("basil"));
    expect(index.indexing).toBe(true);
    expect(await Bun.file(join(dataDir, INDEX_FILE)).exists()).toBe(true);
    await index.rescan();
    expect(index.indexing).toBe(false);
    expect(paths(index, "basil")).toContain("Recipes/Pasta al pomodoro");
    expect(index.backlinks("Work/Ideas").map((b) => b.path)).toEqual(["Welcome"]);
    // Nothing to delete is not an error.
    index.close();
    open.pop();
    deleteIndexFiles(dataDir);
    expect(deleteIndexFiles(dataDir)).toBe(false);
  });
});

describe("search", () => {
  test("words match as prefixes, anywhere in the text, ignoring case and accents", async () => {
    const index = openIndex();
    await index.ready;
    expect(paths(index, "wheelbar")).toEqual(["Projects/Garden plan"]);
    expect(paths(index, "MARIGOLDS")).toEqual(["Projects/Ideas"]);
    await writeFile(join(notesDir, "Café.md"), "# Café\n\nCrème brûlée\n");
    await index.rescan();
    expect(paths(index, "creme brulee")).toEqual(["Café"]);
    await rm(join(notesDir, "Café.md"));
    await index.rescan();
  });

  test("every term must match; phrases match in order; minus excludes", async () => {
    const index = openIndex();
    await index.ready;
    expect(paths(index, "basil seedlings")).toEqual(["Journal/2026-11-24"]);
    expect(paths(index, `"raised beds"`).sort()).toEqual(["Journal/2026-11-24", "Projects/Garden plan"]);
    expect(paths(index, `"beds raised"`)).toEqual([]);
    expect(paths(index, "basil -pasta").sort()).toEqual(["Journal/2026-11-24"]);
    // Exclusions alone find the rest.
    expect(paths(index, "-basil").sort()).toEqual(index.allPaths().filter((p) => !paths(index, "basil").includes(p)).sort());
    expect(paths(index, "")).toEqual([]);
  });

  test("names first: an exact name, then names, then folders, then text", async () => {
    const index = openIndex();
    await index.ready;
    const ideas = paths(index, "ideas");
    expect(ideas.slice(0, 2).sort()).toEqual(["Projects/Ideas", "Work/Ideas"]);
    expect(paths(index, "garden")[0]).toBe("Projects/Garden plan");
    expect(paths(index, "journal").slice(0, 2).sort()).toEqual(["Journal/2026-11-24", "Journal/2026-11-25"]);
  });

  test("results have the name, folder and a snippet with the matches marked", async () => {
    const index = openIndex();
    await index.ready;
    const [result] = search(index, "wheelbarrow");
    expect(result).toMatchObject({ path: "Projects/Garden plan", name: "Garden plan", folder: "Projects" });
    expect(result!.snippet).toContain(`${MARK_START}wheelbarrow${MARK_END}`);
    expect(result!.snippet).not.toContain("\n");
    const [ideas] = search(index, "marigolds");
    expect(ideas!.snippet).toContain("near the kitchen door · \uE000Marigolds\uE001 between");
    // Rendered text: no Markdown syntax, no image.
    const [welcome] = search(index, "sample notes");
    expect(welcome!.path).toBe("Welcome");
    expect(welcome!.snippet).not.toMatch(/\*\*|\[\[|!\[|hills-at-sunset|\.png|^#/);
    // An image reads as its alternative text, and is found by its file name too.
    const [hills] = search(index, "hills");
    expect(hills!.path).toBe("Welcome");
    expect(hills!.snippet).toContain(`${MARK_START}Hills${MARK_END} at sunset`);
    expect(paths(index, "hills-at-sunset.png")).toEqual(["Welcome"]);
    expect(paths(index, "seed-list.txt").sort()).toEqual(["Markdown showcase", "Projects/Garden plan"]);
  });

  test("each note result has the source line of its first match, to open it there", async () => {
    const index = openIndex();
    await index.ready;
    const line = (q: string, path: string) => search(index, q).find((r) => r.path === path)?.line;
    // Words: the first line with all of them (Garden plan line 11: "Four raised beds…").
    expect(line("wheelbarrow", "Projects/Garden plan")).toBe(11);
    expect(line("raised beds", "Projects/Garden plan")).toBe(11);
    // Not all on one line: the first line with any of them (compost is on line 24).
    expect(line("wheelbarrow compost", "Projects/Garden plan")).toBe(11);
    expect(line("pomodoro", "Recipes/Pasta al pomodoro")).toBe(0); // Its heading.
    // A tag, an attribute, a file name: their own line.
    expect(line("#recipe", "Recipes/Pasta al pomodoro")).toBe(29);
    expect(index.search(parseQuery("status:active")).results[0]!.line).toBe(2);
    expect(line(`"hills at sunset png"`, "Welcome")).toBe(4);
    // Only the name matched: the top.
    await writeFile(join(notesDir, "Quince.md"), "Nothing about it in here.\n");
    await index.rescan();
    expect(line("quince", "Quince")).toBeNull();
    await rm(join(notesDir, "Quince.md"));
    await index.rescan();
  });

  test("tags, nested tags and their exclusion", async () => {
    const index = openIndex();
    await index.ready;
    expect(paths(index, "#garden").sort()).toEqual(["Projects/Garden plan", "Projects/Ideas"]);
    expect(paths(index, "#garden -#project")).toEqual(["Projects/Ideas"]);
    expect(paths(index, "#journal basil")).toEqual(["Journal/2026-11-24"]);
    const [tagged] = search(index, "#recipe");
    expect(tagged!.snippet).toBe(`${MARK_START}#recipe${MARK_END} #italian`);
    await writeFile(join(notesDir, "Veg.md"), "Beans #garden/veg\n");
    await index.rescan();
    expect(paths(index, "#garden")).toContain("Veg");
    expect(paths(index, "#garden/veg")).toEqual(["Veg"]);
    expect(paths(index, "#gard")).toEqual([]);
    await rm(join(notesDir, "Veg.md"));
    await index.rescan();
  });

  test("folder: a folder and the ones under it, ignoring case; folder:/ the top; -folder: the others", async () => {
    const index = openIndex();
    await index.ready;
    const all = index.search(parseQuery("is:note"), 1000).results;
    const inProjects = all.filter((r) => r.folder === "Projects" || r.folder.startsWith("Projects/")).map((r) => r.path);
    expect(inProjects.length).toBeGreaterThan(0);
    expect(paths(index, "folder:Projects").sort()).toEqual(inProjects.sort());
    expect(paths(index, "folder:Projects/").sort()).toEqual(inProjects.sort());
    expect(paths(index, "folder:proj")).toEqual([]);
    expect(paths(index, "#garden folder:Projects").sort()).toEqual(["Projects/Garden plan", "Projects/Ideas"]);
    expect(paths(index, "folder:/").sort()).toEqual(all.filter((r) => r.folder === "").map((r) => r.path).sort());
    expect(paths(index, "is:note -folder:Projects").sort()).toEqual(all.filter((r) => !inProjects.includes(r.path)).map((r) => r.path).sort());
    // Files in it too, and the tasks of its notes.
    const found = index.search(parseQuery("folder:Projects/Attachments"));
    expect(found.results).toEqual([]);
    expect(found.files.length).toBeGreaterThan(0);
    expect(found.files.every((f) => f.folder === "Projects/Attachments")).toBe(true);
    const tasks = index.search(parseQuery("is:task folder:Projects"), 1000).tasks;
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.folder.startsWith("Projects"))).toBe(true);
    expect(index.search(parseQuery("is:task -folder:Projects"), 1000).tasks.some((t) => t.folder.startsWith("Projects"))).toBe(false);
  });

  test("tag alternatives match any of them; is:tagged finds notes with any tag", async () => {
    const index = openIndex();
    await index.ready;
    const garden = paths(index, "#garden");
    const recipe = paths(index, "#recipe");
    expect(paths(index, "#garden,recipe").sort()).toEqual([...garden, ...recipe].sort());
    expect(paths(index, "#garden,#recipe -#project").sort()).toEqual(paths(index, "#garden,recipe -#project").sort());
    expect(paths(index, "-#garden,recipe")).not.toContain(garden[0]);
    const all = paths(index, "is:note");
    const tagged = paths(index, "is:tagged");
    expect(tagged).toEqual(expect.arrayContaining([...garden, ...recipe]));
    expect([...tagged, ...paths(index, "is:note -is:tagged")].sort()).toEqual(all.sort());
    // Alone, a note found by is:tagged shows its first tag's line.
    const [first] = search(index, "is:tagged #recipe");
    expect(first!.snippet).toContain(`${MARK_START}#recipe${MARK_END}`);
  });

  test("FTS5 syntax typed in the box is searched as text, never run", async () => {
    const index = openIndex();
    await index.ready;
    for (const q of [`NEAR(a b)`, `basil OR pasta`, `"unclosed`, `*`, `name:x`, `a"b`, `^`, `"" -`, `(((`]) {
      expect(() => index.search(parseQuery(q))).not.toThrow();
    }
    expect(paths(index, "basil or pasta")).toEqual([]); // Lowercase "or" is a word that must match too.
  });

  test("limit, and whether there are more", async () => {
    const index = openIndex();
    await index.ready;
    const { results, more } = index.search(parseQuery("the"), 2);
    expect(results.length).toBe(2);
    expect(more).toBe(true);
  });
});

describe("Attachments", () => {
  const files = (index: NoteIndex, q: string) => index.search(parseQuery(q)).files;

  test("found by any word of their name or folder, with the notes that use them", async () => {
    const index = openIndex();
    await index.ready;
    const [hills] = files(index, "hills");
    expect(hills).toEqual({
      path: "Attachments/hills-at-sunset.png",
      name: "hills-at-sunset.png",
      folder: "Attachments",
      marked: `${MARK_START}hills${MARK_END}-at-sunset.png`,
      usedIn: [{ path: "Welcome", name: "Welcome" }],
    });
    expect(files(index, "sunset png").map((f) => f.path)).toEqual(["Attachments/hills-at-sunset.png"]);
    expect(files(index, "seed-list.txt")[0]!.usedIn.map((n) => n.path)).toEqual(["Markdown showcase", "Projects/Garden plan"]);
    // By folder: every file in Projects/Attachments.
    expect(files(index, "Projects attachments").map((f) => f.name).sort()).toEqual([
      "garden-layout.svg",
      "seed-list.txt",
      "seedlings.png",
    ]);
    // An exact name, with or without its extension, comes first.
    expect(files(index, "seedlings")[0]!.name).toBe("seedlings.png");
  });

  test("a note found only by a file name shows the file's line and the name, marked", async () => {
    const index = openIndex();
    await index.ready;
    // In Welcome the image reads "Hills at sunset": the phrase with "png" is only in its file name.
    const [welcome] = search(index, `"hills at sunset png"`);
    expect(welcome).toMatchObject({ path: "Welcome", snippet: `Hills at sunset · ${MARK_START}hills-at-sunset.png${MARK_END}` });
    // The showcase links to seed-list.txt as "seed list"; Garden plan shows the name as its text.
    const results = search(index, "seed-list.txt");
    expect(results.find((r) => r.path === "Markdown showcase")!.snippet).toBe(
      `An attachment that is not an image: seed list · ${MARK_START}seed-list.txt${MARK_END}`,
    );
    expect(results.find((r) => r.path === "Projects/Garden plan")!.snippet).toContain(
      `(list in ${MARK_START}seed-list.txt${MARK_END})`,
    );
    // Two notes using the same image each show their own line.
    await writeFile(join(notesDir, "Terrace.md"), "# Terrace\n\nView: ![From the terrace](Attachments/hills-at-sunset.png)\n");
    await writeFile(join(notesDir, "Photos.md"), "Some photos\n\n![](Attachments/IMG_2041.jpg)\n");
    await index.rescan();
    const sunset = search(index, "hills-at-sunset");
    expect(sunset.find((r) => r.path === "Terrace")!.snippet).toBe(
      `View: From the terrace · ${MARK_START}hills-at-sunset${MARK_END}.png`,
    );
    // Without alternative text, an image reads as its file name: the text matches, as usual.
    expect(search(index, "img_2041")[0]!.snippet).toBe(`Some photos · ${MARK_START}IMG_2041${MARK_END}.jpg`);
    await rm(join(notesDir, "Terrace.md"));
    await rm(join(notesDir, "Photos.md"));
    await index.rescan();
  });

  test("not for a tag, and minus excludes", async () => {
    const index = openIndex();
    await index.ready;
    expect(files(index, "#garden")).toEqual([]);
    expect(files(index, "hills #samples")).toEqual([]);
    expect(files(index, "attachments -png").map((f) => f.name)).toEqual(["garden-layout.svg", "seed-list.txt"]);
  });

  test("added, renamed and removed on disk; dot files and symlinks never", async () => {
    const index = openIndex();
    await index.ready;
    await writeFile(join(notesDir, "Attachments", "Receipt 2026.pdf"), "pdf");
    await writeFile(join(notesDir, "Attachments", ".hidden.pdf"), "pdf");
    await symlink(join(dataDir, "outside.md"), join(notesDir, "Attachments", "outside.txt"));
    await index.rescan();
    expect(files(index, "receipt").map((f) => f.path)).toEqual(["Attachments/Receipt 2026.pdf"]);
    expect(files(index, "receipt")[0]!.usedIn).toEqual([]);
    expect(files(index, "hidden")).toEqual([]);
    expect(files(index, "outside")).toEqual([]);
    await rename(join(notesDir, "Attachments", "Receipt 2026.pdf"), join(notesDir, "Attachments", "Invoice 2026.pdf"));
    await index.rescan();
    expect(files(index, "receipt")).toEqual([]);
    expect(files(index, "invoice").map((f) => f.path)).toEqual(["Attachments/Invoice 2026.pdf"]);
    await rm(join(notesDir, "Attachments", "Invoice 2026.pdf"));
    await rm(join(notesDir, "Attachments", ".hidden.pdf"));
    await rm(join(notesDir, "Attachments", "outside.txt"));
    await index.rescan();
    expect(files(index, "invoice")).toEqual([]);
  });

  test("links to files are not backlinks of a note with the same name", async () => {
    const index = openIndex();
    await index.ready;
    await writeFile(join(notesDir, "seedlings.png.md"), "# A note named like the image\n");
    await index.rescan();
    expect(index.backlinks("seedlings.png")).toEqual([]);
    await rm(join(notesDir, "seedlings.png.md"));
    await index.rescan();
  });
});

describe("embeds, ![[file]]", () => {
  const dir = () => join(notesDir, "embeds-test");
  beforeAll(async () => {
    await mkdir(dir());
    await writeFile(
      join(dir(), "Gallery.md"),
      "# Gallery\n![[seedlings.png]]\n![[hills-at-sunset.png|Hills]] and ![[nowhere.png]]\n![[Welcome]]\n",
    );
  });
  afterAll(() => rm(dir(), { recursive: true, force: true }));

  test("users of the file they resolve to, by name", async () => {
    const index = openIndex();
    await index.ready;
    expect(index.fileUsers("Projects/Attachments/seedlings.png")).toContain("embeds-test/Gallery");
    const hills = index.attachments().find((f) => f.path === "Attachments/hills-at-sunset.png")!;
    expect(hills.usedIn.map((n) => n.path)).toContain("embeds-test/Gallery");
    expect(index.search(parseQuery("hills")).files[0]!.usedIn.map((n) => n.path)).toContain("embeds-test/Gallery");
    // Found by the file's name, at its line.
    expect(search(index, "seedlings").find((r) => r.path === "embeds-test/Gallery")!.line).toBe(1);
  });

  test("missing files and is:broken; one that names a note is a backlink instead", async () => {
    const index = openIndex();
    await index.ready;
    const missing = index.missingFiles().filter((f) => f.usedIn.some((n) => n.path === "embeds-test/Gallery"));
    expect(missing.map((f) => [f.path, f.usedIn[0]!.line])).toEqual([
      ["nowhere.png", 2],
    ]);
    const broken = search(index, "is:broken").find((r) => r.path === "embeds-test/Gallery")!;
    expect([broken.line, broken.snippet]).toEqual([2, `Hills and nowhere.png → ${MARK_START}nowhere.png${MARK_END}`]);
    expect(backlinks(index, "Welcome")).toContain("embeds-test/Gallery");
    expect(index.linkedFrom("embeds-test/Gallery").notes).toEqual(["Welcome"]);
  });

  test("resolved again when notes and files with the name come and go", async () => {
    const index = openIndex();
    await index.ready;
    const from = "embeds-test/Trip";
    const missing = () => index.missingFiles().map((f) => f.path);
    await writeFile(join(dir(), "Trip.md"), "![[Packing#Clothes]] ![[#Here]]\n");
    try {
      await index.rescan();
      expect(missing()).toContain("Packing#Clothes");
      expect(missing()).not.toContain("#Here");
      // Written by the app (update), then a file of that name, which wins, then the note alone again.
      await writeFile(join(dir(), "Packing.md"), "# Packing\n");
      await index.update("embeds-test/Packing", "# Packing\n");
      expect(backlinks(index, "embeds-test/Packing")).toEqual([from]);
      expect(paths(index, "is:broken")).not.toContain(from);
      expect(index.linkCandidates("embeds-test/Packing", "x/Bag")).toEqual([from]);
      await writeFile(join(dir(), "Packing#Clothes"), "x");
      await index.rescan();
      expect(backlinks(index, "embeds-test/Packing")).toEqual([]);
      expect(index.fileUsers("embeds-test/Packing#Clothes")).toEqual([from]);
      await rm(join(dir(), "Packing#Clothes"));
      await index.rescan();
      expect(backlinks(index, "embeds-test/Packing")).toEqual([from]);
      // The note gone: a missing file again, not an unresolved wikilink.
      await rm(join(dir(), "Packing.md"));
      await index.rescan();
      expect(missing()).toContain("Packing#Clothes");
      expect(paths(index, "is:unresolved")).not.toContain(from);
    } finally {
      for (const f of ["Trip.md", "Packing.md", "Packing#Clothes"]) await rm(join(dir(), f), { force: true });
      await index.rescan();
    }
  });

  test("resolved again when files come and go", async () => {
    const index = openIndex();
    await index.ready;
    await writeFile(join(dir(), "nowhere.png"), "png");
    await mkdir(join(dir(), "Attachments"));
    await writeFile(join(dir(), "Attachments", "seedlings.png"), "png");
    try {
      await index.rescan();
      expect(index.missingFiles().map((f) => f.path)).not.toContain("nowhere.png");
      expect(index.fileUsers("embeds-test/nowhere.png")).toEqual(["embeds-test/Gallery"]);
      // A file of that name next to the note now: the embed prefers it.
      expect(index.fileUsers("embeds-test/Attachments/seedlings.png")).toEqual(["embeds-test/Gallery"]);
      expect(index.fileUsers("Projects/Attachments/seedlings.png")).not.toContain("embeds-test/Gallery");
      expect(paths(index, "is:broken")).not.toContain("embeds-test/Gallery");
    } finally {
      await rm(join(dir(), "nowhere.png"));
      await rm(join(dir(), "Attachments"), { recursive: true });
      await index.rescan();
    }
    expect(index.fileUsers("Projects/Attachments/seedlings.png")).toContain("embeds-test/Gallery");
    expect(index.missingFiles().map((f) => f.path)).toContain("nowhere.png");
  });
});

describe("wikilinks to files, [[file]]", () => {
  const dir = () => join(notesDir, "wikifiles-test");
  beforeAll(async () => {
    await mkdir(dir());
    await writeFile(join(dir(), "Papers.md"), "# Papers\n[[seedlings.png|photo]]\n[[later.pdf]]\n");
  });
  afterAll(() => rm(dir(), { recursive: true, force: true }));

  test("a link to the file it reaches; once the file is gone, a link to a note", async () => {
    const index = openIndex();
    await index.ready;
    expect(index.fileUsers("Projects/Attachments/seedlings.png")).toContain("wikifiles-test/Papers");
    expect(search(index, "is:unresolved").find((r) => r.path === "wikifiles-test/Papers")!.line).toBe(2);
    expect(index.missingFiles().flatMap((f) => f.usedIn).map((n) => n.path)).not.toContain("wikifiles-test/Papers");
    await writeFile(join(dir(), "later.pdf"), "pdf");
    try {
      await index.rescan();
      expect(index.fileUsers("wikifiles-test/later.pdf")).toEqual(["wikifiles-test/Papers"]);
      expect(paths(index, "is:unresolved")).not.toContain("wikifiles-test/Papers");
    } finally {
      await rm(join(dir(), "later.pdf"));
      await index.rescan();
    }
    expect(index.fileUsers("wikifiles-test/later.pdf")).toEqual([]);
    expect(paths(index, "is:unresolved")).toContain("wikifiles-test/Papers");
    expect(paths(index, "is:broken")).not.toContain("wikifiles-test/Papers");
    expect(index.embedCandidates("x/later.pdf")).toEqual([]);
    expect(index.embedCandidates("x/seedlings.png")).toContain("wikifiles-test/Papers");
  });
});

describe("is:note", () => {
  test("every note, by name, narrowed by any other term; never files", async () => {
    const index = openIndex();
    await index.ready;
    expect(paths(index, "is:note").sort()).toEqual(index.allPaths().sort());
    const names = search(index, "is:note").map((r) => r.name.toLowerCase());
    expect(names).toEqual([...names].sort()); // By name, not by folder.
    expect(paths(index, "is:note #garden").sort()).toEqual(paths(index, "#garden").sort());
    expect(paths(index, "is:note -#garden").sort()).toEqual(index.allPaths().filter((p) => !paths(index, "#garden").includes(p)).sort());
    expect(index.search(parseQuery("is:note seed")).files).toEqual([]);
    expect(index.search(parseQuery("seed")).files.length).toBeGreaterThan(0);
    expect(index.search(parseQuery("is:note is:open")).tasks.length).toBeGreaterThan(0); // Tasks win.
    expect(index.search(parseQuery("is:note"), 2).more).toBe(true);
  });

  test("-is: leaves a kind out and finds the others", async () => {
    const index = openIndex();
    await index.ready;
    const files = (q: string) => index.search(parseQuery(q)).files.map((f) => f.path);
    // -is:note: every file, by name, and no notes.
    const all = files("-is:note");
    expect(all.length).toBeGreaterThan(1);
    expect(paths(index, "-is:note")).toEqual([]);
    const names = index.search(parseQuery("-is:note")).files.map((f) => f.name.toLowerCase());
    expect(names).toEqual([...names].sort());
    expect(files("-is:note seed")).toEqual(files("seed"));
    expect(files("-is:note -seed")).toEqual(all.filter((p) => !files("seed").includes(p)));
    expect(files("-is:note #garden")).toEqual([]); // Files have no tags.
    expect(files("is:note -is:note")).toEqual([]);
    // -is:task: notes and files, every one when alone.
    expect(paths(index, "-is:task").sort()).toEqual(index.allPaths().sort());
    expect(files("-is:task").sort()).toEqual([...all].sort());
    expect(paths(index, "-is:task seed")).toEqual(paths(index, "seed"));
    expect(index.search(parseQuery("-is:task")).tasks).toEqual([]);
    // Any exclusion alone: every note without it, and every file (none has a tag or attribute).
    const without = (found: string[]) => index.allPaths().filter((p) => !found.includes(p)).sort();
    expect(paths(index, "-#garden").sort()).toEqual(without(paths(index, "#garden")));
    expect(paths(index, "-status:active").sort()).toEqual(without(paths(index, "status:active")));
    expect(paths(index, "-has:due").sort()).toEqual(without(paths(index, "has:due")));
    expect(paths(index, "-#garden -#journal").sort()).toEqual(without([...paths(index, "#garden"), ...paths(index, "#journal")]));
    expect(files("-#garden").sort()).toEqual([...all].sort());
    expect(files("seed -#garden")).toEqual(files("seed"));
    expect(files("#garden")).toEqual([]);
    expect(index.search(parseQuery("-#garden")).tasks).toEqual([]);
    // -is:done is every task not done (open, in progress, cancelled), -is:open the closed ones.
    const tasks = (q: string) => index.search(parseQuery(q), 100).tasks.map((t) => `${t.path}:${t.line}`);
    expect(tasks("-is:done").sort()).toEqual([...tasks("is:open"), ...tasks("is:cancelled")].sort());
    expect(tasks("-is:open").sort()).toEqual([...tasks("is:done"), ...tasks("is:cancelled")].sort());
    expect(tasks("-is:done #garden")).toEqual(tasks("is:open #garden"));
    expect(tasks("-is:open -is:done")).toEqual(tasks("is:cancelled"));
    expect(tasks("is:cancelled").length).toBe(1);
    expect(tasks("is:task -is:task")).toEqual([]);
  });
});

describe("search examples", () => {
  test("taken from the notes: a word and a phrase of their names, the top two tags and attribute value", async () => {
    const index = openIndex();
    await index.ready;
    expect(index.searchExamples()).toEqual({ word: "ideas", phrase: '"garden plan"', tag: "#garden", otherTag: "#journal", attribute: "status:active" });
  });

  test("none from an empty notes folder; attribute values with spaces quoted; dated notes give no words; the other tag not under the top one", async () => {
    const dir = await mkdtemp(join(tmpdir(), "helium-examples-"));
    try {
      await mkdir(join(dir, "notes", "Journal"), { recursive: true });
      const empty = new NoteIndex(dir, { watch: false, rescanMs: 0, log: () => {} });
      await empty.ready;
      expect(empty.searchExamples()).toEqual({ word: null, phrase: null, tag: null, otherTag: null, attribute: null });
      empty.close();
      await mkdir(join(dir, "notes", "My stuff"));
      await writeFile(join(dir, "notes", "My stuff", "Trip planning.md"), "[with: Anna B] [due: 2026-12-01] [servings: 4]\n\n#journal/travel #trips\n");
      for (const day of ["2026-12-01", "2026-12-02", "2026-12-03"]) await writeFile(join(dir, "notes", "Journal", `${day}.md`), "#journal\n");
      const index = new NoteIndex(dir, { watch: false, rescanMs: 0, log: () => {} });
      await index.ready;
      expect(index.searchExamples()).toEqual({ word: "planning", phrase: '"trip planning"', tag: "#journal", otherTag: "#trips", attribute: 'with:"Anna B"' });
      index.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("attribute names, for suggestions", () => {
  test("every name, most used first, with its common text values but not dates or numbers", async () => {
    const index = openIndex();
    await index.ready;
    const names = index.attributeNames();
    const by = new Map(names.map((n) => [n.name, n]));
    expect(by.get("status")).toEqual({ name: "status", notes: 1, values: [{ value: "active", notes: 1 }] });
    expect(by.get("due")!.values).toEqual([]);
    expect(by.get("servings")!.values).toEqual([]);
    expect(by.get("time")!.values).toEqual([{ value: "30 min", notes: 1 }]);
    expect(names[0]!.name).toBe("due");
    for (let i = 1; i < names.length; i++) expect(names[i - 1]!.notes).toBeGreaterThanOrEqual(names[i]!.notes);
  });
});

describe("attributes and tasks", () => {
  test("a task's own repeat comes with it, as written", async () => {
    await writeFile(
      join(notesDir, "Bills.md"),
      "- [ ] Rent [due: 2026-12-01] [repeat: Monthly]\n  - [ ] Receipt [due: 2026-12-02]\n- [ ] Plants [repeat: every 3 days]\n",
    );
    try {
      const index = openIndex();
      await index.ready;
      const found = index.search(parseQuery("is:open"), 1000).tasks.filter((t) => t.path === "Bills");
      expect(found.map((t) => [t.text, t.repeat])).toEqual([
        ["Rent", "Monthly"],
        ["Receipt", null], // A sub-item does not take its parent's.
        ["Plants", "every 3 days"],
      ]);
    } finally {
      await rm(join(notesDir, "Bills.md")); // The other tests share the folder.
    }
  });

  /** 26 November 2026, local time: `today` in queries. */
  const NOW = new Date(2026, 10, 26, 12, 0);
  const find = (index: NoteIndex, q: string) => index.search(parseQuery(q), 30, NOW);
  const notes = (index: NoteIndex, q: string) => find(index, q).results.map((r) => r.path);
  /** Task texts, without the marks around matching words. */
  const tasks = (index: NoteIndex, q: string) => find(index, q).tasks.map((t) => t.text.replace(/[\uE000\uE001]/g, ""));

  test("changed: tasks take their note's time; not a date matches nothing", async () => {
    const index = openIndex();
    await index.ready;
    expect(notes(index, "changed>2000-01-01").length).toBeGreaterThan(0);
    expect(notes(index, "changed<2000-01-01")).toEqual([]);
    expect(notes(index, "changed:nonsense")).toEqual([]);
    expect(notes(index, "-changed>2000-01-01")).toEqual([]);
    expect(tasks(index, "is:open changed>2000-01-01").length).toBeGreaterThan(0);
    expect(tasks(index, "is:open changed<2000-01-01")).toEqual([]);
  });

  test("notes by attributes anywhere in them: text, numbers and dates, has:, minus", async () => {
    const index = openIndex();
    await index.ready;
    expect(notes(index, "status:active")).toEqual(["Projects/Garden plan"]);
    expect(notes(index, "STATUS:Active")).toEqual(["Projects/Garden plan"]);
    expect(notes(index, "status:waiting")).toEqual([]);
    expect(notes(index, "servings>2")).toEqual(["Recipes/Pasta al pomodoro"]);
    expect(notes(index, "servings>4")).toEqual([]);
    expect(notes(index, "servings>=4")).toEqual(["Recipes/Pasta al pomodoro"]);
    expect(notes(index, `time:"30 min"`)).toEqual(["Recipes/Pasta al pomodoro"]);
    expect(notes(index, "time:30")).toEqual([]); // A number; "30 min" is text.
    // The note's own due date, or its tasks'. Without words, notes are sorted by name.
    expect(notes(index, "due<2027-12-31")).toEqual(["Journal/2026-11-24", "Projects/Garden plan", "Markdown showcase"]);
    expect(notes(index, "due<2026-12-05")).toEqual(["Journal/2026-11-24", "Markdown showcase"]);
    expect(notes(index, "due<today")).toEqual([]);
    expect(notes(index, "due>today+100")).toEqual(["Projects/Garden plan"]);
    expect(notes(index, "has:due")).toEqual(["Journal/2026-11-24", "Projects/Garden plan", "Markdown showcase"]);
    // A task's attribute: its note, the snippet on the task's line.
    const [timber] = find(index, "due:2026-11-26").results;
    expect(timber).toMatchObject({ path: "Journal/2026-11-24" });
    expect(timber!.snippet).toBe(`Call the hardware shop about timber ${MARK_START}due: 2026-11-26${MARK_END}`);
    expect(notes(index, "has:servings -status:active")).toEqual(["Recipes/Pasta al pomodoro"]);
    expect(notes(index, "garden status:active")).toEqual(["Projects/Garden plan"]);
    // The snippet of a search by attribute only: its line, the attribute marked.
    expect(find(index, "status:active").results[0]!.snippet).toBe(`${MARK_START}status: active${MARK_END}`);
    // Files have no attributes.
    expect(find(index, "status:active").files).toEqual([]);
  });

  test("frontmatter: its keys are attributes and its tags hashtags; nested values found as text", async () => {
    const file = join(notesDir, "Imported.md");
    await writeFile(file, "---\ntitle: Seed swap\ntags: [garden, events/spring]\nstatus: planned\nhost:\n  name: Quillfeather\n---\nBring #seeds\n");
    try {
      const index = openIndex();
      await index.ready;
      expect(notes(index, "status:planned")).toEqual(["Imported"]);
      expect(notes(index, `title:"Seed swap"`)).toEqual(["Imported"]);
      expect(notes(index, "#events")).toEqual(["Imported"]);
      expect(notes(index, "#garden #seeds")).toEqual(["Imported"]);
      expect(notes(index, "quillfeather")).toEqual(["Imported"]);
      expect(find(index, "status:planned").results[0]!.line).toBe(3);
    } finally {
      await rm(file);
    }
  });

  test("near: notes and tasks with a location within a distance", async () => {
    // The Duomo in Milan, the Castello Sforzesco 1.1 km from it, and the Colosseum in Rome.
    await writeFile(
      join(notesDir, "Walks.md"),
      "# Walks\n\n[location: 45.46421, 9.19003]\n\n- [ ] Photograph the gate [location: 45.47049, 9.17938]\n- [ ] Coffee nearby\n",
    );
    await writeFile(join(notesDir, "Trip.md"), "[location: 41.89021, 12.49223]\n[place: 45.46421, 9.19003]\n[location: somewhere]\n");
    try {
      const index = openIndex();
      await index.ready;
      expect(notes(index, "near:45.4642,9.19")).toEqual(["Walks"]);
      expect(find(index, "near:45.4642,9.19").results[0]!.snippet).toBe(`${MARK_START}location: 45.46421, 9.19003${MARK_END}`);
      // A list item's location counts for its note, as any attribute does.
      // 45.4705,9.1794 is about 2 m from the gate.
      expect(notes(index, "near:45.4705,9.1794,100m")).toEqual(["Walks"]);
      expect(notes(index, "near:45.4705,9.1794,3m")).toEqual(["Walks"]);
      expect(notes(index, "near:45.4705,9.1794,1m")).toEqual([]);
      expect(notes(index, "near:41.89,12.49")).toEqual(["Trip"]);
      expect(notes(index, "near:45.4642,9.19,600km")).toEqual(["Trip", "Walks"]);
      expect(notes(index, "near:45.4642,9.19,400km")).toEqual(["Walks"]);
      expect(notes(index, "has:location -near:45.4642,9.19")).toEqual(["Trip"]);
      // Only `location`, not another attribute holding coordinates; here was not replaced.
      expect(notes(index, "near:45.4642,9.19,10m")).toEqual(["Walks"]);
      expect(notes(index, "near:here")).toEqual([]);
      // Tasks: their own location, or else their note's.
      expect(tasks(index, "is:open near:45.4705,9.1794,100m")).toEqual(["Photograph the gate"]);
      expect(tasks(index, "is:open near:45.4642,9.19,100m")).toEqual(["Coffee nearby"]);
    } finally {
      await rm(join(notesDir, "Walks.md"));
      await rm(join(notesDir, "Trip.md"));
    }
  });

  test("is:open and is:done: tasks, open ones by due date", async () => {
    const index = openIndex();
    await index.ready;
    const open = find(index, "is:open").tasks;
    expect(open.slice(0, 4).map((t) => [t.text, t.due, t.path])).toEqual([
      ["Call the hardware shop about timber", "2026-11-26", "Journal/2026-11-24"],
      ["Something to do", "2026-12-01", "Markdown showcase"],
      ["Build the second bed", "2026-12-10", "Projects/Garden plan"],
      ["Buy compost", "2027-02-01", "Projects/Garden plan"],
    ]);
    expect(open.every((t) => t.state === "open" || t.state === "doing")).toBe(true);
    expect(open.length).toBe(11);
    expect(tasks(index, "is:done").sort()).toEqual(["Done task", "Order seeds (list in seed-list.txt)", "Ordered the seeds", "Something done"]);
    expect(tasks(index, "is:doing")).toEqual(["Something in progress"]);
    expect(tasks(index, "is:cancelled")).toEqual(["Something cancelled"]);
    expect(find(index, "is:task").tasks.length).toBe(16);
    // Without a due date: by note, as the note listing sorts, then by line.
    expect(open.slice(4).map((t) => t.path)).toEqual([
      "Journal/2026-11-25",
      "Markdown showcase",
      "Markdown showcase",
      "Markdown showcase",
      "Markdown showcase",
      "Markdown showcase",
      "Projects/Garden plan",
    ]);
    expect(find(index, "is:open").results).toEqual([]); // Tasks only.
  });

  test("tasks by due date: only their own, today and relative dates", async () => {
    const index = openIndex();
    await index.ready;
    expect(tasks(index, "is:open due<today")).toEqual([]);
    expect(tasks(index, "is:open due<=today")).toEqual(["Call the hardware shop about timber"]);
    expect(tasks(index, "is:open due<today+7")).toEqual(["Call the hardware shop about timber", "Something to do"]);
    expect(tasks(index, "is:open due>yesterday due<tomorrow")).toEqual(["Call the hardware shop about timber"]);
    expect(tasks(index, "is:open due:tomorrow")).toEqual([]);
    expect(tasks(index, "is:open due:yesterday+1")).toEqual(["Call the hardware shop about timber"]);
    expect(tasks(index, "is:open has:due").length).toBe(4);
    // Garden plan's own due date (2027-03-15) is not its tasks'.
    expect(tasks(index, "is:open due:2027-03-15")).toEqual([]);
    expect(tasks(index, "is:open -has:due").length).toBe(7);
  });

  test("tasks by their note's attributes, tags and words", async () => {
    const index = openIndex();
    await index.ready;
    expect(tasks(index, "is:open status:active")).toEqual(["Build the second bed", "Buy compost", "Transplant seedlings after the last frost"]);
    expect(tasks(index, "is:open #journal")).toEqual(["Call the hardware shop about timber", "Write the seed list into Garden plan"]);
    // Words in the task's text, or its note's name.
    expect(tasks(index, "is:open garden")).toEqual([
      "Build the second bed",
      "Buy compost",
      "Write the seed list into Garden plan",
      "Transplant seedlings after the last frost",
    ]);
    expect(tasks(index, "is:open garden -compost")).not.toContain("Buy compost");
    const [marked] = find(index, "is:open seed list").tasks;
    expect(marked!.text).toBe(`Write the ${MARK_START}seed${MARK_END} ${MARK_START}list${MARK_END} into Garden plan`);
  });

  test("a date without a time is the whole day", async () => {
    const index = openIndex();
    await index.ready;
    await writeFile(join(notesDir, "Timed.md"), "- [ ] At two [due: 2026-12-15 14:00]\n- [ ] Next day [due: 2026-12-16]\n");
    await index.rescan();
    const both = ["At two", "Next day"];
    expect(tasks(index, "is:open due:2026-12-15")).toEqual(["At two"]);
    expect(tasks(index, "is:open due<=2026-12-15")).toContain("At two");
    expect(tasks(index, "is:open due<2026-12-15")).not.toContain("At two");
    expect(tasks(index, "is:open due>2026-12-15").filter((t) => both.includes(t))).toEqual(["Next day"]);
    expect(tasks(index, "is:open due>=2026-12-15").filter((t) => both.includes(t))).toEqual(both);
    // A time: quoted, or with T.
    expect(tasks(index, `is:open due>"2026-12-15 12:00"`).filter((t) => both.includes(t))).toEqual(both);
    expect(tasks(index, "is:open due<2026-12-15T12:00")).not.toContain("At two");
    expect(tasks(index, "is:open due<2026-12-15T15:00")).toContain("At two");
    expect(notes(index, "due:2026-12-15")).toEqual(["Timed"]);
    // An hour of one digit, in the note or in the search.
    await writeFile(join(notesDir, "Timed.md"), "- [ ] At nine [due: 2026-12-15 9:00]\n");
    await index.rescan();
    expect(tasks(index, "is:open due:2026-12-15")).toEqual(["At nine"]);
    expect(tasks(index, "is:open due<2026-12-15T10:00")).toContain("At nine");
    expect(tasks(index, `is:open due<"2026-12-15 9:00"`)).not.toContain("At nine");
    expect(tasks(index, `is:open due<="2026-12-15 9:00"`)).toContain("At nine");
    await rm(join(notesDir, "Timed.md"));
    await index.rescan();
  });

  test("a task's own attribute wins over its note's", async () => {
    const index = openIndex();
    await index.ready;
    await writeFile(join(notesDir, "Mixed.md"), "[status: active]\n\n- [ ] Follows the note\n- [ ] Its own [status: waiting]\n");
    await index.rescan();
    expect(tasks(index, "is:open status:active")).toContain("Follows the note");
    expect(tasks(index, "is:open status:active")).not.toContain("Its own");
    expect(tasks(index, "is:open status:waiting")).toEqual(["Its own"]);
    await rm(join(notesDir, "Mixed.md"));
    await index.rescan();
  });
});

describe("backlinks", () => {
  test("through wikilinks by name, by path and with display text, and relative links", async () => {
    const index = openIndex();
    await index.ready;
    expect(backlinks(index, "Projects/Garden plan")).toEqual([
      "Journal/2026-11-24",
      "Journal/2026-11-25",
      "Markdown showcase", // [Garden plan](Projects/Garden%20plan.md)
      "Projects/Ideas",
      "Recipes/Pasta al pomodoro",
      "Welcome",
    ]);
    expect(backlinks(index, "Projects/Ideas")).toEqual(["Projects/Garden plan", "Welcome"]);
    expect(backlinks(index, "Work/Ideas")).toEqual(["Welcome"]);
    const [first] = index.backlinks("Journal/2026-11-24");
    expect(first).toEqual({
      path: "Journal/2026-11-25",
      name: "2026-11-25",
      folder: "Journal",
      line: 2,
      context: "Morning walk, clear sky. Yesterday: 2026-11-24.",
    });
  });

  test("follow the client's rules when names are shared, and change as notes come and go", async () => {
    const index = openIndex();
    await index.ready;
    await writeFile(join(notesDir, "Work", "Standup.md"), "See [[Ideas]] and [[Reading list]].\n");
    await index.rescan();
    // A shared name prefers the linking note's folder.
    expect(backlinks(index, "Work/Ideas")).toEqual(["Welcome", "Work/Standup"]);
    expect(backlinks(index, "Projects/Ideas")).not.toContain("Work/Standup");
    // A link to a missing note becomes a backlink once the note exists.
    expect(backlinks(index, "Reading list")).toEqual([]);
    await writeFile(join(notesDir, "Reading list.md"), "# Reading list\n");
    await index.rescan();
    expect(backlinks(index, "Reading list").sort()).toEqual(["Welcome", "Work/Standup"]);
    await rm(join(notesDir, "Work", "Standup.md"));
    await rm(join(notesDir, "Reading list.md"));
    await index.rescan();
    expect(backlinks(index, "Work/Ideas")).toEqual(["Welcome"]);
  });

  test("leave out the note's links to itself", async () => {
    const index = openIndex();
    await index.ready;
    expect(backlinks(index, "Markdown showcase")).not.toContain("Markdown showcase");
  });
});

describe("changes", () => {
  test("a re-scan reads only files whose time or size changed, and drops deleted ones", async () => {
    const index = openIndex();
    await index.ready;
    const file = join(notesDir, "Work", "Ideas.md");
    const original = await Bun.file(file).text();
    // Same size and time as before: not read again (the index still has the old text).
    const then = new Date("2026-11-01T10:00:00Z");
    await utimes(file, then, then);
    await index.rescan();
    await writeFile(file, original.replace("Templates", "Tamplotes"));
    await utimes(file, then, then);
    await index.rescan();
    expect(paths(index, "tamplotes")).toEqual([]);
    // A new time: read again.
    await utimes(file, new Date(), new Date());
    await index.rescan();
    expect(paths(index, "tamplotes")).toEqual(["Work/Ideas"]);
    await writeFile(file, original);

    await rename(join(notesDir, "Work", "Ideas.md"), join(notesDir, "Work", "Plans.md"));
    await index.rescan();
    expect(index.allPaths()).toContain("Work/Plans");
    expect(index.allPaths()).not.toContain("Work/Ideas");
    await rename(join(notesDir, "Work", "Plans.md"), join(notesDir, "Work", "Ideas.md"));
    await index.rescan();
  });

  test("update indexes a note saved by Helium Notes at once", async () => {
    const index = openIndex();
    await index.ready;
    const file = join(notesDir, "Quick.md");
    await writeFile(file, "kumquat\n");
    await index.update("Quick", "kumquat\n");
    expect(paths(index, "kumquat")).toEqual(["Quick"]);
    await rm(file);
    await index.rescan();
    expect(paths(index, "kumquat")).toEqual([]);
  });

  test("the watcher picks up changes made elsewhere, in subfolders too", async () => {
    const index = openIndex({ watch: true, debounceMs: 20 });
    await index.ready;
    await mkdir(join(notesDir, "new", "deep"), { recursive: true });
    await writeFile(join(notesDir, "new", "deep", "Elsewhere.md"), "persimmon\n");
    const deadline = Date.now() + 5000;
    while (!paths(index, "persimmon").length && Date.now() < deadline) await Bun.sleep(25);
    expect(paths(index, "persimmon")).toEqual(["new/deep/Elsewhere"]);
    await rm(join(notesDir, "new"), { recursive: true });
    while (paths(index, "persimmon").length && Date.now() < deadline + 5000) await Bun.sleep(25);
    expect(paths(index, "persimmon")).toEqual([]);
  });
});

describe("journal entries", () => {
  test("come after the other notes in relevance order, exact names first, other sorts unchanged", async () => {
    const dir = await mkdtemp(join(tmpdir(), "helium-journal-"));
    try {
      await mkdir(join(dir, "notes", "Journal"), { recursive: true });
      const notes: [string, string, number][] = [
        ["Journal/2026-11-01", "#garden compost compost compost compost\n", 3],
        ["Journal/2026-11-02", "#garden compost compost compost\n", 4],
        ["Journal/Ideas", "#garden compost\n", 1],
        ["Compost bins", "#garden compost\n", 2],
      ];
      for (const [name, text, day] of notes) {
        const file = join(dir, "notes", name + ".md");
        await writeFile(file, text);
        await utimes(file, new Date(2026, 10, day), new Date(2026, 10, day));
      }
      const index = new NoteIndex(dir, { watch: false, rescanMs: 0, log: () => {} });
      open.push(index);
      await index.ready;
      const order = (q: string, sort: "relevance" | "name" | "modified" = "relevance", journal: string | null = "Journal") =>
        index.search(parseQuery(q), 30, new Date(), sort, journal).results.map((r) => r.path);
      // With words: best match first, then the entries, best first.
      expect(order("compost")).toEqual(["Compost bins", "Journal/Ideas", "Journal/2026-11-01", "Journal/2026-11-02"]);
      // Without words, by name: the dates would come first.
      expect(order("#garden")).toEqual(["Compost bins", "Journal/Ideas", "Journal/2026-11-01", "Journal/2026-11-02"]);
      expect(order("#garden", "relevance", null)).toEqual(["Journal/2026-11-01", "Journal/2026-11-02", "Compost bins", "Journal/Ideas"]);
      // A note named exactly as searched still comes first, even an entry.
      expect(order("2026-11-02")[0]).toBe("Journal/2026-11-02");
      // A sort asked for is kept as it is.
      expect(order("#garden", "name")).toEqual(["Journal/2026-11-01", "Journal/2026-11-02", "Compost bins", "Journal/Ideas"]);
      expect(order("compost", "modified")).toEqual(["Journal/2026-11-02", "Journal/2026-11-01", "Compost bins", "Journal/Ideas"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("sorting notes", () => {
  test("by relevance, by name, or the most recently changed first", async () => {
    const dir = await mkdtemp(join(tmpdir(), "helium-sort-"));
    try {
      await mkdir(join(dir, "notes"));
      const notes: [string, string, number][] = [
        ["Beta", "#pinned compost compost compost\n", 3],
        ["Alpha", "#pinned compost\n", 1],
        ["Gamma", "#pinned nothing here\n", 2],
        // A query widget's words are not the note's: never found by them.
        ["Delta", "Widgets\n\n```query sort=name\ncompost\n```\n", 4],
      ];
      for (const [name, text, day] of notes) {
        const file = join(dir, "notes", name + ".md");
        await writeFile(file, text);
        await utimes(file, new Date(2026, 10, day), new Date(2026, 10, day));
      }
      const index = new NoteIndex(dir, { watch: false, rescanMs: 0, log: () => {} });
      open.push(index);
      await index.ready;
      const order = (q: string, sort?: "relevance" | "name" | "modified") =>
        index.search(parseQuery(q), 30, new Date(), sort).results.map((r) => r.path);
      expect(order("compost")).toEqual(["Beta", "Alpha"]);
      expect(order("compost", "name")).toEqual(["Alpha", "Beta"]);
      expect(order("#pinned")).toEqual(["Alpha", "Beta", "Gamma"]); // No words: by name.
      expect(order("#pinned", "relevance")).toEqual(["Alpha", "Beta", "Gamma"]);
      expect(order("#pinned", "modified")).toEqual(["Beta", "Gamma", "Alpha"]);
      expect(order("compost", "modified")).toEqual(["Beta", "Alpha"]);
      expect(index.search(parseQuery("#pinned"), 1, new Date(), "modified").more).toBe(true);
      // changed: the file's time, a day (local) or a minute; today is 4 November at noon.
      const at = new Date(2026, 10, 4, 12);
      const changed = (q: string) => index.search(parseQuery(q), 30, at).results.map((r) => r.path);
      expect(changed("changed:2026-11-02")).toEqual(["Gamma"]);
      expect(changed("changed:today")).toEqual(["Delta"]);
      expect(changed("changed>today-2")).toEqual(["Beta", "Delta"]);
      expect(changed("#pinned changed>2026-11-02")).toEqual(["Beta"]);
      expect(changed("#pinned changed>=2026-11-02")).toEqual(["Beta", "Gamma"]);
      expect(changed("#pinned changed<2026-11-02")).toEqual(["Alpha"]);
      expect(changed("#pinned changed<=2026-11-02")).toEqual(["Alpha", "Gamma"]);
      expect(changed("#pinned -changed<=2026-11-02")).toEqual(["Beta"]);
      expect(changed('changed:"2026-11-03 00:00"')).toEqual(["Beta"]);
      expect(changed('changed:"2026-11-03 00:01"')).toEqual([]);
      expect(changed("compost changed>2026-11-01")).toEqual(["Beta"]); // With words too.
      expect(index.search(parseQuery("gamma")).results[0]!.modified).toBe(new Date(2026, 10, 2).getTime());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

test("due counts: open tasks overdue and due today, by the day given, notes' own due dates left out", async () => {
  const dir = await mkdtemp(join(tmpdir(), "helium-due-"));
  try {
    await mkdir(join(dir, "notes"));
    await writeFile(
      join(dir, "notes", "A.md"),
      [
        "[due: 2026-11-01]",
        "- [ ] late [due: 2026-11-30]",
        "- [ ] later today [due: 2026/12/02 23:30]",
        "- [ ] today [due: 2026-12-02]",
        "- [x] done late [due: 2026-11-01]",
        "- [ ] tomorrow [due: 2026-12-03]",
        "- [ ] no date",
        "- [/] in progress, late [due: 2026-12-01]",
        "- [-] cancelled, late [due: 2026-11-01]",
        "",
      ].join("\n"),
    );
    await writeFile(join(dir, "notes", "B.md"), "- [ ] also late [due: 2025-01-01]\n");
    const index = new NoteIndex(dir, { watch: false, rescanMs: 0, log: () => {} });
    open.push(index);
    await index.ready;
    expect(index.dueCounts("2026-12-02")).toEqual({ overdue: 3, today: 2 });
    expect(index.dueCounts("2026-12-03")).toEqual({ overdue: 5, today: 1 });
    expect(index.dueCounts("2024-01-01")).toEqual({ overdue: 0, today: 0 });
    // A time passes, and says when it will.
    expect(index.dueCounts("2026-12-02 23:29")).toEqual({ overdue: 3, today: 2 });
    expect(index.nextOverdue("2026-12-02 23:29")).toBe("2026-12-02 23:30");
    expect(index.dueCounts("2026-12-02 23:30")).toEqual({ overdue: 4, today: 1 });
    expect(index.nextOverdue("2026-12-02 23:30")).toBeNull();
    expect(index.nextOverdue("2026-12-01 10:00")).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("tasks in progress are open, cancelled ones neither open nor done", async () => {
  const dir = await mkdtemp(join(tmpdir(), "helium-states-"));
  try {
    await mkdir(join(dir, "notes"));
    await writeFile(
      join(dir, "notes", "A.md"),
      ["- [x] done [due: 2026-11-01]", "- [-] cancelled [due: 2026-11-01]", "- [ ] open [due: 2026-12-05]", "- [/] doing [due: 2026-12-01]", ""].join("\n"),
    );
    const index = new NoteIndex(dir, { watch: false, rescanMs: 0, log: () => {} });
    open.push(index);
    await index.ready;
    const tasks = (q: string) => index.search(parseQuery(q), 30).tasks.map((t) => `${t.text}:${t.state}`);
    expect(tasks("is:open")).toEqual(["doing:doing", "open:open"]);
    expect(tasks("is:doing")).toEqual(["doing:doing"]);
    expect(tasks("is:done")).toEqual(["done:done"]);
    expect(tasks("is:cancelled")).toEqual(["cancelled:cancelled"]);
    expect(tasks("-is:done")).toEqual(["doing:doing", "open:open", "cancelled:cancelled"]);
    // Open first, then done, then cancelled.
    expect(tasks("is:task")).toEqual(["doing:doing", "open:open", "done:done", "cancelled:cancelled"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("tag counts: notes per tag, nested tags counted for their parents once per note", async () => {
  const dir = await mkdtemp(join(tmpdir(), "helium-tags-"));
  try {
    await mkdir(join(dir, "notes"));
    await writeFile(join(dir, "notes", "A.md"), "#garden #garden/veg #garden/veg again\n");
    await writeFile(join(dir, "notes", "B.md"), "#Garden/fruit\n");
    await writeFile(join(dir, "notes", "C.md"), "#work `#notatag`\n");
    const index = new NoteIndex(dir, { watch: false, rescanMs: 0, log: () => {} });
    open.push(index);
    await index.ready;
    expect(index.tagCounts()).toEqual([
      { tag: "garden", notes: 2 },
      { tag: "garden/fruit", notes: 1 },
      { tag: "garden/veg", notes: 1 },
      { tag: "work", notes: 1 },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("links-to: and linked-from:", () => {
  const dir = () => join(notesDir, "linking-test");
  beforeAll(async () => {
    await mkdir(dir());
    await writeFile(
      join(dir(), "Hub.md"),
      "# Hub\nSee [[Spoke one]] and [the second](Second.md).\n![[seedlings.png]]\n[[Hub]] itself, and [[Missing note]]\n",
    );
    await writeFile(join(dir(), "Spoke one.md"), "# Spoke one\n- [ ] Call about [[Hub]] tomorrow\n- [ ] Unrelated\n");
    await writeFile(join(dir(), "Second.md"), "# Second\nNothing here.\n");
    await writeFile(join(dir(), "Other.md"), "# Other\nAlso [[linking-test/Hub|the hub]].\n");
  });
  afterAll(() => rm(dir(), { recursive: true, force: true }));
  const inDir = (index: NoteIndex, q: string) => paths(index, `${q} folder:linking-test`).sort();

  test("links-to: the notes linking to a note, by name or path, with the line of the link", async () => {
    const index = openIndex();
    await index.ready;
    expect(inDir(index, "links-to:Hub")).toEqual(["linking-test/Other", "linking-test/Spoke one"]);
    expect(inDir(index, `links-to:"linking-test/Hub"`)).toEqual(["linking-test/Other", "linking-test/Spoke one"]);
    expect(inDir(index, "links-to:hub")).toEqual(["linking-test/Other", "linking-test/Spoke one"]);
    const other = search(index, "links-to:Hub").find((r) => r.path === "linking-test/Other")!;
    expect(other.line).toBe(1);
    expect(other.snippet).toBe(`Also the ${MARK_START}hub${MARK_END}.`);
    // Files never link: a links-to search finds notes only.
    expect(index.search(parseQuery("links-to:Hub")).files).toEqual([]);
    expect(paths(index, "links-to:Nowhere")).toEqual([]);
  });

  test("links-to: an attachment", async () => {
    const index = openIndex();
    await index.ready;
    expect(paths(index, "links-to:seedlings.png")).toContain("linking-test/Hub");
    expect(paths(index, "links-to:seedlings.png")).not.toContain("linking-test/Other");
  });

  test("linked-from: the notes and files a note links to, existing ones, not itself", async () => {
    const index = openIndex();
    await index.ready;
    expect(paths(index, "linked-from:Hub").sort()).toEqual(["linking-test/Second", "linking-test/Spoke one"]);
    expect(index.search(parseQuery("linked-from:Hub")).files.map((f) => f.path)).toEqual(["Projects/Attachments/seedlings.png"]);
    expect(index.linkedFrom("linking-test/Hub")).toEqual({ notes: ["linking-test/Spoke one", "linking-test/Second"], files: ["Projects/Attachments/seedlings.png"] });
    expect(paths(index, "linked-from:Second")).toEqual([]);
  });

  test("left out, combined, and the tasks of the linking notes", async () => {
    const index = openIndex();
    await index.ready;
    expect(inDir(index, "-links-to:Hub")).toEqual(["linking-test/Hub", "linking-test/Second"]);
    expect(inDir(index, "links-to:Hub OR linked-from:Hub")).toEqual(["linking-test/Other", "linking-test/Second", "linking-test/Spoke one"]);
    expect(inDir(index, "links-to:Hub Call")).toEqual(["linking-test/Spoke one"]);
    const tasks = index.search(parseQuery("links-to:Hub is:open")).tasks.map((t) => t.text);
    expect(tasks).toContain("Call about Hub tomorrow");
    expect(tasks).toContain("Unrelated");
  });
});

describe("in:", () => {
  const dir = () => join(notesDir, "in-test");
  beforeAll(async () => {
    await mkdir(join(dir(), "Old/in-test"), { recursive: true });
    await writeFile(join(dir(), "Trip.md"), "# Trip\n* [ ] Book the ferry\n* [x] Buy a map\n");
    await writeFile(join(dir(), "Packing.md"), "# Packing\nFor the [[Trip]].\n* [ ] Find the tent\n");
    // The same name, and a path ending as the first one's.
    await writeFile(join(dir(), "Old/in-test/Trip.md"), "# Trip\n* [ ] An old task\n");
  });
  afterAll(() => rm(dir(), { recursive: true, force: true }));
  const tasks = (index: NoteIndex, q: string) => index.search(parseQuery(q)).tasks.map((t) => t.text.replaceAll(MARK_START, "").replaceAll(MARK_END, ""));

  test("a note's tasks, by name or path, not those of others", async () => {
    const index = openIndex();
    await index.ready;
    expect(tasks(index, "is:open in:in-test/Trip")).toEqual(["Book the ferry"]);
    expect(tasks(index, "is:task in:packing")).toEqual(["Find the tent"]);
    expect(tasks(index, "is:task in:in-test/Old/in-test/Trip")).toEqual(["An old task"]);
    expect(tasks(index, "is:task in:in-test/Trip ferry")).toEqual(["Book the ferry"]);
    expect(tasks(index, "is:task in:Nowhere")).toEqual([]);
  });

  test("the note itself, never files; left out, in an OR and in a group", async () => {
    const index = openIndex();
    await index.ready;
    expect(paths(index, "in:in-test/Trip")).toEqual(["in-test/Trip"]);
    expect(index.search(parseQuery("in:in-test/Trip")).files).toEqual([]);
    expect(paths(index, "in:Nowhere")).toEqual([]);
    expect(paths(index, "-in:Packing folder:in-test").sort()).toEqual(["in-test/Old/in-test/Trip", "in-test/Trip"]);
    expect(paths(index, "in:Packing OR in:in-test/Trip").sort()).toEqual(["in-test/Packing", "in-test/Trip"]);
    expect(tasks(index, "is:open in:Packing OR in:in-test/Trip").sort()).toEqual(["Book the ferry", "Find the tent"]);
    expect(tasks(index, "is:open folder:in-test -(in:Packing OR in:in-test/Trip)")).toEqual(["An old task"]);
    expect(tasks(index, "is:open (in:Packing tent) OR in:in-test/Trip").sort()).toEqual(["Book the ferry", "Find the tent"]);
  });
});

describe("places, for a Map widget", () => {
  const dir = () => join(notesDir, "places-test");
  beforeAll(async () => {
    await mkdir(dir());
    await writeFile(
      join(dir(), "Trip.md"),
      "# Trip\n[location: 45.0, 9.0]\n\n* Duomo [location: 45.46421, 9.19003] at dusk\n* [ ] Book the boat [location: 45.9, 8.5]\n* [ ] Pack\n* Nowhere [location: the lake]\n",
    );
    await writeFile(join(dir(), "Inn.md"), "# Inn\nThe inn [location: 45.465, 9.19] #inn\n");
  });
  afterAll(() => rm(dir(), { recursive: true, force: true }));
  const found = (index: NoteIndex, q: string, limit = 100) => index.places(parseQuery(`${q} folder:places-test`), limit);

  test("every location of the notes found, with its line's text; not those that cannot be read", async () => {
    const index = openIndex();
    await index.ready;
    const { places, morePlaces } = found(index, "");
    expect(places.map((p) => [p.name, p.text, p.lat, p.lon])).toEqual([
      ["Inn", "The inn #inn", 45.465, 9.19],
      ["Trip", "", 45, 9],
      ["Trip", "Duomo at dusk", 45.46421, 9.19003],
      ["Trip", "Book the boat", 45.9, 8.5],
    ]);
    expect(places[2]).toMatchObject({ path: "places-test/Trip", folder: "places-test", line: 3 });
    expect(morePlaces).toBe(false);
    expect(found(index, "#inn").places.map((p) => p.name)).toEqual(["Inn"]);
    expect(found(index, "in:Trip").places).toHaveLength(3);
    expect(found(index, "", 2)).toMatchObject({ places: [{ name: "Inn" }, { name: "Trip" }], morePlaces: true });
    expect(found(index, "#nothing").places).toEqual([]);
  });

  test("a place's text is its line's, a table's row whole, without the locations", async () => {
    const file = join(dir(), "Stops.md");
    await writeFile(
      file,
      [
        "---", "location: 45.1, 9.1", "---", "# Stops", "",
        "| Day | Place | Where | Notes |", "| --- | --- | --- | --- |",
        "| 1 | **Duomo** di Milano | [location: 45.46421, 9.19003] | book [status: maybe] |",
        "| 2 | | [location: 45.9, 8.5] Isola Bella | |",
        "| | | [Location: -45.98,9.23] | |",
        "", "From [location: 45.4, 9.4] to [location: 45.5, 9.5]", "by train", "", "[location: 45.3, 9.3]", "",
      ].join("\n"),
    );
    const index = openIndex();
    await index.ready;
    expect(found(index, "in:Stops").places.map((p) => [p.text, p.line])).toEqual([
      ["", 1],
      ["1 · Duomo di Milano · book status: maybe", 7],
      ["2 · Isola Bella", 8],
      ["", 9],
      ["From to", 11],
      ["From to", 11],
      ["", 14],
    ]);
    await rm(file);
  });

  test("near: only the places within it; tasks: their own place, else their note's", async () => {
    const index = openIndex();
    await index.ready;
    expect(found(index, "near:45.464,9.19,500m").places.map((p) => p.text)).toEqual(["The inn #inn", "Duomo at dusk"]);
    expect(found(index, "is:open").places.map((p) => [p.text, p.lat])).toEqual([
      ["Book the boat", 45.9],
      ["Pack", 45],
    ]);
    expect(found(index, "is:open near:45.9,8.5").places.map((p) => p.text)).toEqual(["Book the boat"]);
  });
});

describe("broken and unresolved links", () => {
  const dir = () => join(notesDir, "links-test");
  beforeAll(async () => {
    await mkdir(dir());
    await writeFile(
      join(dir(), "Broken.md"),
      [
        "# Broken",
        "![Gone](Attachments/gone.png)",
        "See [plan](../Projects/Garden%20plan.md) and [old](Old%20note.md).",
        "[[Welcome]] [[welcome]] [[Work/Ideas]] [[WORK/ideas]] [[Nowhere]]",
        "- [ ] fix [[Nowhere]]",
        "",
      ].join("\n"),
    );
    await writeFile(join(dir(), "Folder.md"), "Only [[elsewhere/Ideas]] here.\n");
    await writeFile(join(dir(), "Fine.md"), "[[Welcome]] and ![hills](../Attachments/hills-at-sunset.png)\n");
  });
  afterAll(() => rm(dir(), { recursive: true, force: true }));

  test("is:broken: a missing file or image, or a relative link to a missing note; at the first one", async () => {
    const index = openIndex();
    await index.ready;
    const found = search(index, "is:broken");
    expect(found.map((r) => [r.path, r.line])).toEqual([["links-test/Broken", 1]]);
    expect(found[0]!.snippet).toBe(`Gone → ${MARK_START}links-test/Attachments/gone.png${MARK_END}`);
    expect(index.search(parseQuery("is:broken")).files).toEqual([]);
    expect(paths(index, "-is:broken")).not.toContain("links-test/Broken");
    expect(paths(index, "-is:broken")).toContain("links-test/Fine");

    // Put the file back: only the relative link to the missing note is left.
    await mkdir(join(dir(), "Attachments"));
    await writeFile(join(dir(), "Attachments", "gone.png"), "png");
    try {
      await index.rescan();
      expect(search(index, "is:broken").map((r) => [r.path, r.line])).toEqual([["links-test/Broken", 2]]);
    } finally {
      await rm(join(dir(), "Attachments"), { recursive: true });
      await index.rescan();
    }
  });

  test("is:unresolved: wikilinks to no note, by name in any case or by folder, as the client resolves them", async () => {
    const index = openIndex();
    await index.ready;
    const found = search(index, "is:unresolved");
    expect(found.map((r) => [r.path, r.line]).sort()).toEqual([
      ["Welcome", 12],
      ["links-test/Broken", 3],
      ["links-test/Folder", 0],
    ]);
    expect(found.find((r) => r.path === "links-test/Folder")!.snippet).toBe(`Only elsewhere/Ideas here. → ${MARK_START}elsewhere/Ideas${MARK_END}`);
    // Combined with words, and with tasks: the tasks of those notes.
    expect(paths(index, "is:unresolved elsewhere")).toEqual(["links-test/Folder"]);
    expect(index.search(parseQuery("is:open is:unresolved")).tasks.map((t) => [t.path, t.line])).toEqual([["links-test/Broken", 4]]);
    expect(index.search(parseQuery("is:open -is:unresolved")).tasks.map((t) => t.path)).not.toContain("links-test/Broken");
  });

  test("missing files, with the notes linking to them at the first such line", async () => {
    const index = openIndex();
    await index.ready;
    expect(index.missingFiles()).toEqual([
      {
        path: "links-test/Attachments/gone.png",
        name: "gone.png",
        folder: "links-test/Attachments",
        usedIn: [{ path: "links-test/Broken", name: "Broken", folder: "links-test", line: 1 }],
      },
    ]);
    expect(index.missingFileCount()).toBe(1);
  });
});

describe("OR and parentheses", () => {
  const sorted = (list: string[]) => [...new Set(list)].sort();
  const union = (index: NoteIndex, ...queries: string[]) => sorted(queries.flatMap((q) => paths(index, q)));
  const taskKeys = (index: NoteIndex, q: string) => index.search(parseQuery(q), 1000).tasks.map((t) => `${t.path}:${t.line}`);
  const taskUnion = (index: NoteIndex, ...queries: string[]) => sorted(queries.flatMap((q) => taskKeys(index, q)));

  test("notes with either term; OR joins only the terms beside it", async () => {
    const index = openIndex();
    await index.ready;
    expect(sorted(paths(index, "#garden OR #recipe"))).toEqual(sorted(paths(index, "#garden,recipe")));
    expect(sorted(paths(index, "basil OR marigolds"))).toEqual(union(index, "basil", "marigolds"));
    expect(paths(index, "basil OR marigolds").length).toBeGreaterThan(1);
    // The other terms apply to both.
    expect(sorted(paths(index, "#journal basil OR marigolds"))).toEqual(union(index, "#journal basil", "#journal marigolds"));
    expect(sorted(paths(index, "marigolds OR #recipe"))).toEqual(union(index, "marigolds", "#recipe"));
    expect(sorted(paths(index, "status:active OR -is:tagged"))).toEqual(union(index, "status:active", "is:note -is:tagged"));
  });

  test("each note shows the line of the alternative it has", async () => {
    const index = openIndex();
    await index.ready;
    const found = search(index, "marigolds OR #recipe");
    const ideas = found.find((r) => r.path === "Projects/Ideas")!;
    expect(ideas.snippet.toLowerCase()).toContain(`${MARK_START}marigolds${MARK_END}`);
    expect(ideas.line).not.toBeNull();
    const recipe = found.find((r) => r.path === paths(index, "#recipe")[0])!;
    expect(recipe.snippet).toContain(`${MARK_START}#recipe${MARK_END}`);
    // Words only: one full-text match, best first, its words marked.
    for (const r of search(index, "basil OR marigolds")) expect(r.snippet).toContain(MARK_START);
  });

  test("parentheses: all the terms inside, on one side of an OR, or left out together", async () => {
    const index = openIndex();
    await index.ready;
    expect(sorted(paths(index, "(#garden status:active) OR #recipe"))).toEqual(union(index, "#garden status:active", "#recipe"));
    expect(sorted(paths(index, "(#garden status:active) #recipe"))).toEqual(sorted(paths(index, "#garden status:active #recipe")));
    const all = paths(index, "is:note");
    const left = paths(index, "#garden status:active");
    expect(left.length).toBeGreaterThan(0);
    expect(sorted(paths(index, "is:note -(#garden status:active)"))).toEqual(sorted(all.filter((p) => !left.includes(p))));
    expect(sorted(paths(index, "-(#garden OR #recipe)"))).toEqual(sorted(paths(index, "-#garden -#recipe")));
    expect(sorted(paths(index, "(basil OR marigolds) (#journal OR #garden)"))).toEqual(
      union(index, "basil #journal", "basil #garden", "marigolds #journal", "marigolds #garden"),
    );
  });

  test("files by their name and folder: never by a tag", async () => {
    const index = openIndex();
    await index.ready;
    const files = (q: string) => index.search(parseQuery(q), 1000).files.map((f) => f.path).sort();
    const named = files("hills");
    expect(named.length).toBeGreaterThan(0);
    expect(files("hills OR #recipe")).toEqual(named);
    expect(files("#garden OR #recipe")).toEqual([]);
    expect(files("hills OR zzzznothing")).toEqual(named);
    // Every file lacks a tag.
    expect(files("hills OR -#garden")).toEqual(files("-#garden"));
    expect(files("hills OR -#garden").length).toBeGreaterThan(named.length);
  });

  test("tasks: alternatives of filters, of words, and of both; groups left out", async () => {
    const index = openIndex();
    await index.ready;
    expect(sorted(taskKeys(index, "is:open #journal OR status:active"))).toEqual(taskUnion(index, "is:open #journal", "is:open status:active"));
    expect(sorted(taskKeys(index, "is:open compost OR timber"))).toEqual(taskUnion(index, "is:open compost", "is:open timber"));
    expect(sorted(taskKeys(index, "is:open compost OR #journal"))).toEqual(taskUnion(index, "is:open compost", "is:open #journal"));
    expect(taskKeys(index, "is:open compost OR #journal").length).toBeGreaterThan(2);
    const open = taskKeys(index, "is:open");
    const out = taskUnion(index, "is:open due<today+30", "is:open #journal");
    // Tasks without a due date are not left out by a due date they do not have.
    expect(sorted(taskKeys(index, "is:open -(due<today+30 OR #journal)"))).toEqual(sorted(open.filter((k) => !out.includes(k))));
    expect(sorted(taskKeys(index, "is:open -(compost OR #journal)"))).toEqual(
      sorted(open.filter((k) => !taskUnion(index, "is:open compost", "is:open #journal").includes(k))),
    );
    // A task `is:` inside an OR makes it a search of tasks.
    expect(sorted(taskKeys(index, "#garden OR is:open"))).toEqual(taskUnion(index, "is:task #garden", "is:open"));
    expect(sorted(taskKeys(index, "is:done OR is:cancelled"))).toEqual(taskUnion(index, "is:done", "is:cancelled"));
    const [marked] = index.search(parseQuery("is:open compost OR #journal")).tasks.filter((t) => t.text.includes("ompost"));
    expect(marked!.text).toContain(`${MARK_START}compost${MARK_END}`);
  });

  test("notes and tasks in one OR: a QueryError", async () => {
    const index = openIndex();
    await index.ready;
    expect(() => index.search(parseQuery("is:note OR is:open"))).toThrow(QueryError);
    expect(() => index.search(parseQuery("is:open (#garden OR is:note)"))).toThrow(QueryError);
    // Outside an OR, is:note is ignored with tasks, as before.
    expect(() => index.search(parseQuery("is:note is:open"))).not.toThrow();
  });
});
