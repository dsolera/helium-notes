/**
 * The one queue every change to the notes folder goes through (saves, renames, deletes,
 * attachments, imports): one at a time, so two cannot both pass the same check (a note's
 * version, a free name) before either writes.
 */
export class WriteQueue {
  /** Settles when the last change queued so far is done, whether it failed or not. */
  tail: Promise<void> = Promise.resolve();

  /** Told after each change is done, failed or not: what follows the notes folder (sharing/). */
  private readonly listeners: (() => void)[] = [];

  /** Calls `listener` after each change from now on. */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  /** Runs `fn` after every change queued before it. */
  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn);
    const done = () => {
      for (const listener of this.listeners) listener();
    };
    this.tail = result.then(done, done);
    return result;
  }
}
