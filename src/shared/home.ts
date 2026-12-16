/**
 * Home is an ordinary note, `Home.md` at the top of the notes folder, shown at `/`. It can be
 * edited like any other note, but not renamed or deleted from Markling (the server refuses).
 */

/** The home note's path: `Home.md` at the top of the notes folder. */
export const HOME_PATH = "Home";

/**
 * The widgets Home keeps: the notes changed last and the tags. On its own, it is what `/` offers
 * when it finds no home note (someone who lost Home already knows the app); after the guide, it
 * ends the home note of a first start.
 */
export const HOME_WIDGETS = `\`\`\`query title="Recently changed" show=notes sort=modified limit=20
is:note
\`\`\`

\`\`\`tags title="Tags"
\`\`\`
`;

/** The home note offered when `/` finds none: a heading and the widgets. */
export const HOME_CONTENT = `# Home

${HOME_WIDGETS}`;

/**
 * The home note of a first start (storage.ts): a short guide to the app and to Markdown that keeps
 * the files portable, written as tasks to tick, then the widgets. Each habit is shown in use,
 * rendered (Edit shows its source); tags, attributes and the image are in code, so a new instance
 * has none of them. The guide is meant to be deleted once read; nothing depends on it.
 */
export const HOME_GUIDE = `# Home

Welcome to Markling. Every note is a plain Markdown file in your data folder: what you write here stays readable in any editor, now and later. This page is a note too, yours to change.

## Try it

* [ ] Tick this box: tasks are ticked right here, without editing.
* [ ] Press **Edit**, change a word on this page, then **Done**. Saving is automatic.
* [ ] Open [[My first note]]: it does not exist yet, so its link looks different, and opening it creates it.
* [ ] In that note, write a tag such as \`#idea\`, then tap it in view mode to see every note that has it.
* [ ] Write a task with \`* [ ] \`, then type \`[due: \` after it and pick **Today**: the date turns a colour.
* [ ] Search with <kbd>/</kbd> or <kbd>Ctrl</kbd>+<kbd>K</kbd>, for words, \`#tags\` or \`is:open\`.

## Writing Markdown that lasts

Everything below shows a habit in use: press **Edit** to see how it is written. These habits keep notes tidy here and readable in any other app.

### Headings in order

This page has one \`#\` title, then \`##\` sections and \`###\` parts, never skipping a level. From three headings a note gets a table of contents at its right edge, and a link can go straight to one: [[#Tables]].

### Blank lines between blocks

These two lines have no blank line between them.
Markling shows this one on a line of its own, but most other apps would join it to the one above, into one paragraph.

So leave a blank line between paragraphs, as before this one, and around headings, lists, tables and code.

### Lists and tasks

* Every bullet starts with \`*\`, as the editor writes it
  * Sub-items are indented under their item, so moving an item (Alt+↑ and Alt+↓) takes them along
* [x] A task is a bullet with a box

1. Numbered steps
2. Keep their order

A blank line keeps two lists apart, as above.

### Emphasis

**Bold** for what matters, *italic* for a word to stress, ==highlight== sparingly, ~~struck through~~ for what no longer applies, and keys to press as <kbd>Ctrl</kbd>+<kbd>K</kbd>, one of the few HTML tags Markling shows. Never a bold line instead of a heading: only real headings reach the table of contents and can be linked.

> A quote starts with \`>\` on each of its lines.

### Links

Double brackets for your own notes, as [[My first note]]: they follow a rename, and the note linked to lists this one under it. Ordinary links for the web, with text that says where they go: [the CommonMark tutorial](https://commonmark.org/help/), never "click here".

Give every image a few words of description, as in \`![Hills at sunset](Attachments/hills.png)\`: they show when the image cannot, and search finds them.

### Code

Back quotes for \`inline code\`. A block gets three of them and its language, for colours and a Copy button:

\`\`\`js
const greeting = "Hello";
console.log(greeting);
\`\`\`

### Tables

| Plant  | Sow   | Harvest   |
|--------|-------|-----------|
| Tomato | March | August    |
| Basil  | April | July      |

Always a header row. On a computer, the **Tidy** button lines up the columns, as here, so the file reads well as plain text.

### Tags and attributes

Tags such as \`#garden\` say what a note is about: put them at its end, or in the tags of its frontmatter. Attributes such as \`[status: draft]\` record facts, and \`status:draft\` finds them. They are in code here only so that this page adds none to your notes.

Use folders for where a note lives, tags for what it is about, links for how notes connect.

## More

* **Help**, in the menu (or <kbd>?</kbd>), sums up the syntax, searches, widgets and shortcuts; the README is the full reference.
* **Settings** turns on the journal (a folder for daily notes, opened by **Today**) and more.

When you know your way around, delete everything from **Try it** down to here: what remains is your home page.

${HOME_WIDGETS}`;
