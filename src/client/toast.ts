/**
 * Toasts: short confirmations of what just happened ("Renamed", "Deleted"), at the bottom of the
 * screen (above the bottom bar on phones), gone after a few seconds. One at a time: a new one
 * replaces the one shown. They live outside the page, so a toast stays while the app moves to
 * another page (Home, after a delete). Anything to decide or act on (a conflict, unsaved edits,
 * an error) is a banner in the page instead, never a toast: it would vanish before it is read.
 */
import { t } from "../shared/i18n";
import { h } from "./dom";

/** A button at the end of the toast: a link (`href`, opened in the app) or an action (`run`). */
export interface ToastAction {
  /** Its text; a `\n` breaks it over two lines, to keep a long one narrow. */
  label: string;
  href?: string;
  run?: () => void;
}

export interface ToastOptions {
  action?: ToastAction;
  /** How long it stays, in ms; null: until it is dismissed or replaced (work in progress). */
  duration?: number | null;
}

/** Long enough to read a line; longer when there is a button to reach. */
const DURATION_MS = 4000;
const DURATION_WITH_ACTION_MS = 6000;
/** How far a toast is swiped sideways before it goes. */
const SWIPE_PX = 64;

const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

/**
 * The live region holding the toast, always in the page, so screen readers announce what is put
 * in it (politely, without interrupting).
 */
let region: HTMLElement | null = null;

function host(): HTMLElement {
  if (region?.isConnected) return region;
  region = h("div", { class: "toasts", role: "status", "aria-live": "polite" });
  document.body.append(region);
  return region;
}

export interface Toast {
  dismiss: () => void;
}

/** Shows `content` in a toast, replacing the one shown. */
export function showToast(content: string | Node | (string | Node)[], options: ToastOptions = {}): Toast {
  const region = host();
  const { action } = options;
  const duration = options.duration === undefined ? (action ? DURATION_WITH_ACTION_MS : DURATION_MS) : options.duration;

  const close = h("button", { type: "button", class: "toast-close", "aria-label": t("toast.dismiss"), title: t("toast.dismiss") });
  close.innerHTML = CLOSE_ICON;
  const button =
    action &&
    (action.href
      ? h("a", { href: action.href, "data-nav": true, class: "toast-action" }, action.label)
      : h("button", { type: "button", class: "toast-action" }, action.label));
  const toast = h(
    "div",
    { class: "toast" },
    h("p", { class: "toast-text" }, ...(Array.isArray(content) ? content : [content])),
    ...(button ? [button] : []),
    close,
  );

  let timer: number | undefined;
  let gone = false;
  const start = () => {
    if (duration !== null && !gone) timer = window.setTimeout(dismiss, duration);
  };
  const stop = () => window.clearTimeout(timer);

  function dismiss(): void {
    if (gone) return;
    gone = true;
    stop();
    toast.classList.add("leaving");
    const remove = () => toast.remove();
    toast.addEventListener("animationend", remove, { once: true });
    // No animation (reduced motion), or it never ends: removed anyway.
    window.setTimeout(remove, 300);
  }

  close.addEventListener("click", dismiss);
  button?.addEventListener("click", () => {
    action?.run?.();
    dismiss();
  });
  // Kept while it is read or reached: the timer waits while the pointer or the focus is on it.
  toast.addEventListener("pointerenter", stop);
  toast.addEventListener("pointerleave", start);
  toast.addEventListener("focusin", stop);
  toast.addEventListener("focusout", (e) => {
    if (!toast.contains(e.relatedTarget as Node | null)) start();
  });
  swipeAway(toast, dismiss);

  for (const old of region.querySelectorAll<HTMLElement>(".toast")) old.remove();
  region.append(toast);
  start();
  return { dismiss };
}

/** Swiped sideways on a touch screen, the toast follows the finger and goes past a short distance. */
function swipeAway(toast: HTMLElement, dismiss: () => void): void {
  let from: number | null = null;
  let id = -1;
  toast.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || (e.target as Element).closest("a, button")) return;
    from = e.clientX;
    id = e.pointerId;
    toast.setPointerCapture(id);
  });
  toast.addEventListener("pointermove", (e) => {
    if (from === null || e.pointerId !== id) return;
    const dx = e.clientX - from;
    toast.style.transform = `translateX(${dx}px)`;
    toast.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 200));
  });
  const end = (e: PointerEvent) => {
    if (from === null || e.pointerId !== id) return;
    const dx = e.clientX - from;
    from = null;
    if (Math.abs(dx) > SWIPE_PX) {
      toast.style.transform = `translateX(${Math.sign(dx) * 120}%)`;
      toast.style.opacity = "0";
      dismiss();
    } else {
      toast.style.transform = "";
      toast.style.opacity = "";
    }
  };
  toast.addEventListener("pointerup", end);
  toast.addEventListener("pointercancel", end);
}
