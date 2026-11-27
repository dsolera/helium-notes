/**
 * Whether the on-screen keyboard is open, as the `keyboard-open` class on <html>, so the bottom
 * bar (styles.css) can step aside while typing in a field on the page, and come back as soon as
 * the keyboard is closed.
 *
 * Focus alone is not enough: on Android, closing the keyboard (Back, or its collapse key) leaves
 * the focus in the field, which hid the bar until something else was tapped. So the keyboard
 * counts as open while a text field has the focus *and* the visible height is clearly less than
 * the tallest seen at this width: the keyboard shrinks it (Android Chrome resizes the page,
 * iOS Safari only the visual viewport; both show in `visualViewport.height`). The browser's own
 * bars, appearing and hiding as the page scrolls, change it by far less than the threshold.
 */

/** Height the keyboard must take away, in CSS pixels: more than a browser's address bar. */
const KEYBOARD_MIN = 150;

/** A field that brings up the on-screen keyboard. */
const TEXT_FIELD =
  "input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=range], [type=color], [type=file]), textarea, select, [contenteditable]:not([contenteditable='false'])";

export function watchKeyboard(): void {
  const viewport = window.visualViewport;
  const root = document.documentElement;
  const height = () => viewport?.height ?? window.innerHeight;
  let width = window.innerWidth;
  let tallest = height();

  const update = () => {
    // Turning the phone resets what "full height" means.
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      tallest = height();
    }
    tallest = Math.max(tallest, height());
    const typing = document.activeElement?.matches(TEXT_FIELD) ?? false;
    root.classList.toggle("keyboard-open", typing && tallest - height() > KEYBOARD_MIN);
  };

  (viewport ?? window).addEventListener("resize", update);
  document.addEventListener("focusin", update);
  // After the focus has moved: focusout fires while the old field still has it.
  document.addEventListener("focusout", () => setTimeout(update, 0));
  update();
}
