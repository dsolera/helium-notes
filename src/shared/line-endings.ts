/**
 * Line endings of a note being edited. The editor works in LF (CodeMirror splits on any line
 * ending and joins with \n), and gives a note back with the ending most of its line breaks have:
 * a note written with CRLF stays CRLF, one mixing both takes the more common one, as a whole.
 */

/** Whether a note is written with CRLF line endings: when at least half of its line breaks are. */
export function usesCrlf(text: string): boolean {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  return crlf > 0 && crlf * 2 >= (text.match(/\n/g)?.length ?? 0);
}

/** The editor's LF text written with CRLF when `crlf`. */
export function withEndings(text: string, crlf: boolean): string {
  return crlf ? text.replace(/\n/g, "\r\n") : text;
}

/** Any text in LF, as the editor holds it (\r\n and a lone \r both a line break). */
export function asLf(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}
