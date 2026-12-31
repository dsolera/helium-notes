/**
 * Videos of YouTube and Vimeo in a note (Requirements: 68). The renderer leaves a card with the
 * title and a play button (markdown.ts); nothing is asked of the site, not even a thumbnail,
 * until it is tapped: only then is the player's frame made here.
 *
 * The frame is on the site's own origin, sandboxed: it cannot read the page nor take it elsewhere.
 * It may run its scripts and use its own storage (`allow-same-origin` is its origin, not ours),
 * and open the video on its site. The site gets this server's address (the referrer), which
 * YouTube's player asks for, never the note's.
 */
import { t } from "../shared/i18n";
import { parseVideo, playerUrl } from "../shared/video";
import { h } from "./dom";
import { showToast } from "./toast";

const SANDBOX = "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation";
const ALLOW = "autoplay; encrypted-media; fullscreen; picture-in-picture";

/** Makes the video cards under `root` play when tapped. */
export function playableVideos(root: HTMLElement): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>(".video-embed-play")) button.onclick = () => play(button);
}

function play(button: HTMLButtonElement): void {
  const link = button.parentElement?.querySelector<HTMLAnchorElement>(".video-embed-open");
  // Read again from the link: the frame's address is always one built from checked parts.
  const video = link && parseVideo(link.href);
  if (!video) return;
  if (!navigator.onLine) {
    showToast(t("widgets.notOffline"));
    return;
  }
  const frame = h("iframe", {
    class: video.tall ? "video-embed-player tall" : "video-embed-player",
    title: button.querySelector(".video-embed-title")?.textContent ?? "",
    sandbox: SANDBOX,
    allow: ALLOW,
    referrerpolicy: "strict-origin-when-cross-origin",
    src: playerUrl(video),
  });
  button.replaceWith(frame);
  frame.focus();
}
