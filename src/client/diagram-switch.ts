/**
 * Whether ```mermaid blocks are drawn as diagrams (`mermaid.enabled` in config.yaml, Requirements:
 * 46), as the server last said with the journal's answer (journal.ts), asked at every note. Until
 * the first answer it is not known: a note drawn before then (its copy kept on the device) waits
 * for it, and stays as code if it never comes (offline).
 */
let on: boolean | null = null;
const waiting: ((on: boolean) => void)[] = [];

export function setDiagramsOn(value: unknown): void {
  if (typeof value !== "boolean") return;
  on = value;
  for (const resolve of waiting.splice(0)) resolve(value);
}

/** The setting, once known. */
export function diagramsOn(): Promise<boolean> {
  return on !== null ? Promise.resolve(on) : new Promise((resolve) => waiting.push(resolve));
}

/**
 * Draws the diagrams in a note shown in view mode, once the setting is known to be on: Mermaid's
 * code (diagrams.ts) is loaded only then, and only for a note with a ```mermaid block. Offline,
 * without that code, the blocks stay code.
 */
export function drawDiagramsWhenOn(article: HTMLElement): void {
  const has = [...article.querySelectorAll("pre > code")].some((c) => [...c.classList].some((k) => k.toLowerCase() === "language-mermaid"));
  if (!has) return;
  void diagramsOn().then((on) => {
    if (!on) return;
    import("./diagrams").then(
      (m) => m.drawDiagrams(article),
      () => {}, // Offline, or not kept by the service worker: the blocks stay code.
    );
  });
}
