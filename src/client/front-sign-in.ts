/**
 * A sign-in page in front of the server (Cloudflare Access and the like; Requirements: 66), whose
 * session ends while the page is open: it answers the page's own requests instead of Helium Notes
 * (api.ts says when), and can ask to sign in only when a page is opened. A banner under the top
 * bar says so and reloads the page, on every screen and while editing, as nothing is saved
 * meanwhile. Taken away at the server's next answer: signed in again from another tab, say.
 */
import { t } from "../shared/i18n";
import { onFrontSignIn } from "./api";
import { messageBanner } from "./banner";
import { h } from "./dom";

/** Starts watching. The element holds the banner, kept across screens (main.ts). */
export function watchFrontSignIn(): HTMLElement {
  const place = h("div", { class: "banners front-sign-in" });
  onFrontSignIn((needed) => {
    if (!needed) return place.replaceChildren();
    if (place.hasChildNodes()) return;
    place.append(
      messageBanner("notice", t("frontSignIn.text"), {
        actions: [h("button", { type: "button", onclick: () => location.reload() }, t("frontSignIn.reload"))],
      }),
    );
  });
  return place;
}
