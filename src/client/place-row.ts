/**
 * A place's row in a Map widget (Requirements: 67), in the list under the map and in a pin's popup.
 * In another note, that note's title and folder, as notes are listed elsewhere, once
 * for all its places, with how many. In the note being read, whose title would only repeat, the
 * text of the place's line, and the link goes to that line on the page itself.
 */
import { t } from "../shared/i18n";
import { noteUrl } from "../shared/links";
import { formatLocation, type Place } from "../shared/location";
import { h } from "./dom";
import { groupByNote } from "./map-groups";
import { lineAnchor } from "./search-view";

export interface PlaceRowOptions {
  /** The note the widget is in. */
  path: string;
  /** Whether that note is the page shown, whose lines a link can go to: not embedded in another, nor offline. */
  onPage: boolean;
  /** Where a place in another note opens it. */
  open: "top" | "line";
}

/** What a place goes by: its note's title, or in the widget's own note its line's text (its coordinates, alone on the line). */
export function placeName(place: Place, path: string): string {
  return place.path === path ? place.text || formatLocation(place) : place.name;
}

/** The rows for `places` (groupByNote). `popup`: says what a tap does for a place on this page. */
export function placeRows(places: readonly Place[], options: PlaceRowOptions, popup = false): HTMLLIElement[] {
  return groupByNote(places, options.path).map((row) => placeRow(row[0]!, row.length, options, popup));
}

/** One row: a place, the first of `count` in another note. */
function placeRow(place: Place, count: number, { path, onPage, open }: PlaceRowOptions, popup: boolean): HTMLLIElement {
  const own = place.path === path;
  const here = own && onPage;
  const beside = [place.folder, count > 1 ? t("count.places", { count }) : ""].filter(Boolean).join(" · ");
  return h(
    "li",
    {},
    h(
      "a",
      {
        class: "place-row",
        // A bare `#L12` scrolls to the line, and highlights it (note-view.ts); the top of the note being read would be no answer.
        href: here ? lineAnchor(place.line) : noteUrl(place.path) + lineAnchor(own || open === "line" ? place.line : undefined),
        ...(here ? {} : { "data-nav": true }),
        ...(own ? {} : { title: place.path }),
      },
      own
        ? h("span", { class: "place-line" }, placeName(place, path))
        : h("span", { class: "item-head" }, h("span", { class: "item-name" }, place.name), beside && h("span", { class: "item-folder" }, beside)),
      here && popup && h("span", { class: "item-text" }, t("widgets.showInNote")),
    ),
  );
}
