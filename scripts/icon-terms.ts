/**
 * Writes the icons' search terms (src/client/icon-terms.json) and categories
 * (src/client/icon-categories.json) from Font Awesome Free's own metadata
 * (src/client/icon-terms-build.ts). The icon suggestions (icon-completion.ts) and the Icon dialog
 * (icon-dialog.ts) find an icon by these words too: "money" offers dollar-sign and coins, not only
 * money-bill; the dialog lists the categories. Run after updating @fortawesome/fontawesome-free (a
 * test fails until both match it):
 *
 *   docker compose run --rm helium-notes bun scripts/icon-terms.ts
 */
import { writeFile } from "node:fs/promises";
import { buildIconCategories, buildIconTerms, readCategories, readMeta } from "../src/client/icon-terms-build";

const termsFile = new URL("../src/client/icon-terms.json", import.meta.url);
const categoriesFile = new URL("../src/client/icon-categories.json", import.meta.url);
const table = buildIconTerms(await readMeta());
const categories = buildIconCategories(await readCategories(), Object.keys(table));
await writeFile(termsFile, JSON.stringify(table) + "\n");
await writeFile(categoriesFile, JSON.stringify(categories) + "\n");
console.log(`${Object.keys(table).length} icons and their search terms, and ${categories.length} categories, written to src/client`);
