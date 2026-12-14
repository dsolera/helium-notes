/**
 * Printing a note (Requirements: 4): the print styles are in styles.css (`@media print`). Here,
 * just before printing: the folded sections on the page (`<details>`, in notes and list blocks'
 * ticked items) are opened, so the paper has all of the note, and the links to the web whose text
 * is not their address are marked (`data-print-href`), so the address is printed after the text;
 * both undone afterwards.
 */
export function installPrint(): void {
  let undo: (() => void)[] = [];
  addEventListener("beforeprint", () => {
    for (const d of document.querySelectorAll<HTMLDetailsElement>(".content details:not([open])")) {
      d.open = true;
      undo.push(() => (d.open = false));
    }
    for (const a of document.querySelectorAll<HTMLAnchorElement>(".content .markdown a[href^='http']")) {
      if (sameAddress(a.textContent ?? "", a.href)) continue;
      a.dataset.printHref = a.href;
      undo.push(() => delete a.dataset.printHref);
    }
  });
  addEventListener("afterprint", () => {
    for (const step of undo) step();
    undo = [];
  });
}

/** Whether a link's text is its address already, give or take the scheme, `www.` and a final slash. */
export function sameAddress(text: string, href: string): boolean {
  const bare = (s: string) => s.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");
  let decoded = href;
  try {
    decoded = decodeURI(href);
  } catch {
    // Not valid percent-encoding: compared as it is.
  }
  return bare(text) === bare(href) || bare(text) === bare(decoded);
}
