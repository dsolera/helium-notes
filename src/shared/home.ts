/**
 * Home is an ordinary note, `Home.md` at the top of the notes folder, shown at `/`. It can be
 * edited like any other note, but not renamed or deleted from Markling (the server refuses).
 */

/** The home note's path: `Home.md` at the top of the notes folder. */
export const HOME_PATH = "Home";

/**
 * What the home note starts as: written on the first start (storage.ts), and offered when `/`
 * finds no home note.
 */
export const HOME_CONTENT = `# Home

\`\`\`query title="Recently changed" show=notes sort=modified limit=20
is:note
\`\`\`

\`\`\`tags title="Tags"
\`\`\`
`;
