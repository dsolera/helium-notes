/**
 * The server updated under a page left open (Requirements: 60): every answer of the API names the
 * server's version (`X-Helium-Version`), and when it is not this page's own, a banner above whatever
 * screen is shown offers to refresh. Never by itself: the page may hold something half done.
 */
import { t } from "../shared/i18n";
import { VERSION } from "../shared/version";
import { onServerVersion } from "./api";
import { messageBanner } from "./banner";
import { h } from "./dom";

/** What an answer from a server at version `server` means for the banner: show it, take it away, or leave it. */
export function updateStep(server: string, page: string, offered: string): "show" | "clear" | "keep" {
  if (server === offered) return "keep";
  // Back at the page's own version (an update undone): nothing to refresh for.
  return server === page ? "clear" : "show";
}

/**
 * Starts watching. The element holds the banner, kept across screens (main.ts); hidden while
 * editing (styles.css), shown after Done.
 */
export function watchUpdates(): HTMLElement {
  const updateBanners = h("div", { class: "banners update-banners" });
  // The version the banner was last shown for: put off with Later, it returns only for another.
  let offered = VERSION;
  onServerVersion((version) => {
    const step = updateStep(version, VERSION, offered);
    if (step === "keep") return;
    offered = version;
    updateBanners.replaceChildren();
    if (step === "clear") return;
    updateBanners.append(
      messageBanner("notice", t("update.available", { version }), {
        actions: [
          h("button", { type: "button", onclick: () => location.reload() }, t("update.refresh")),
          h("button", { type: "button", onclick: () => updateBanners.replaceChildren() }, t("update.later")),
        ],
      }),
    );
  });
  return updateBanners;
}
