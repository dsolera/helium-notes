/**
 * The "Cannot connect" screen (Requirements: 34): shown when the server cannot be reached at start
 * (or on a navigation) and the address is nothing this device can show offline (a note kept or
 * created on it, a new note, Search: main.ts). With a session on this device, it lists the notes
 * kept for reading offline; New note and Search are in the top bar (header.ts). Try again checks
 * once more; `retry` answers once the check is done, and the screen says so if it is still shown.
 */
import { t } from "../shared/i18n";
import { errorMessage } from "./api";
import { messageBanner } from "./banner";
import { h } from "./dom";
import { keptNotesSection } from "./offline-note-view";
import { wasSignedIn } from "./signed-in";
import type { View } from "./views";

export function offlineView(err: unknown, retry: () => Promise<void>, notice: string | null = null): View {
  const message = h("p", {}, errorMessage(err));
  const again = h("button", { type: "button" }, t("offline.tryAgain"));
  again.addEventListener("click", async () => {
    again.disabled = true;
    await retry();
    again.disabled = false;
    if (again.isConnected) message.textContent = t("offline.stillOffline");
  });
  return {
    title: t("offline.cannotConnect"),
    content: h(
      "div",
      { class: "narrow offline" },
      notice && messageBanner("notice", notice),
      h("section", { class: "card" }, message, h("div", { class: "dialog-actions" }, again)),
      // Notes kept for reading offline (offline-notes.ts), when there are any.
      wasSignedIn() && keptNotesSection(),
    ),
  };
}
