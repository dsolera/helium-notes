/**
 * Writes the icons' search terms (src/client/icon-terms.json) from Font Awesome Free's own
 * metadata (src/client/icon-terms-build.ts). The icon suggestions (icon-completion.ts) find an
 * icon by these words too: "money" offers dollar-sign and coins, not only money-bill. Run after
 * updating @fortawesome/fontawesome-free (a test fails until the table matches it):
 *
 *   docker compose run --rm markling bun scripts/icon-terms.ts
 */
import { writeFile } from "node:fs/promises";
import { buildIconTerms, readMeta } from "../src/client/icon-terms-build";

const file = new URL("../src/client/icon-terms.json", import.meta.url);
const table = buildIconTerms(await readMeta());
await writeFile(file, JSON.stringify(table) + "\n");
console.log(`${Object.keys(table).length} icons and their search terms written to ${file.pathname}`);
