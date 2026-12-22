import { t } from "./i18n";

/**
 * Home is an ordinary note, `Home.md` at the top of the notes folder, shown at `/`. It can be
 * edited like any other note, but not renamed or deleted from Helium Notes (the server refuses).
 */

/** The home note's path: `Home.md` at the top of the notes folder. */
export const HOME_PATH = "Home";

/**
 * The widgets Home keeps: the notes changed last and the tags. On its own, it is what `/` offers
 * when it finds no home note (someone who lost Home already knows the app); above the guide, it
 * starts the home note of a first start. Their titles in the interface's language, as the user
 * would write them; the settings and search are syntax.
 */
export function homeWidgets(): string {
  return `\`\`\`query title="${t("home.recent")}" show=notes sort=modified limit=20
is:note
\`\`\`

\`\`\`tags title="${t("widgetDialog.kindTags")}"
\`\`\`
`;
}

/** The home note offered when `/` finds none: a heading and the widgets. */
export function homeContent(): string {
  return `# ${t("nav.home")}

${homeWidgets()}`;
}

/**
 * The home note of a first start (storage.ts), in the language set then: the widgets, then a
 * short guide to the app and to Markdown that keeps the files portable, starting with tasks to tick.
 * Each habit is shown in use, rendered (Edit shows its source); tags, attributes and the image
 * are in code, so a new instance has none of them. The guide is meant to be deleted once read,
 * from its heading to the end of the note, as it says; nothing depends on it. A translation keeps its syntax (tags, attributes, `is:open`) as it is.
 */
export function homeGuide(): string {
  return `# ${t("nav.home")}

${homeWidgets()}
${t("home.guide")}`;
}
