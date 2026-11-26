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
