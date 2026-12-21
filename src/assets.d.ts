/** Files imported with `{ type: "file" }` (fonts, default icons): the import is the file's path. */
declare module "*.woff2" {
  const path: string;
  export default path;
}

declare module "*.png" {
  const path: string;
  export default path;
}

declare module "*.svg" {
  const path: string;
  export default path;
}

/** The sample notes and templates, embedded for a demo (server/demo-samples.ts). */
declare module "*.md" {
  const path: string;
  export default path;
}

declare module "*.txt" {
  const path: string;
  export default path;
}
