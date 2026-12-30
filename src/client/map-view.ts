/**
 * The map of a Map widget (Requirements: 67), drawn with Leaflet from the map images (tiles) of
 * the provider in config.yaml. Loaded by widget-view.ts only for a note with such a widget, once
 * the server has said that maps are on: until then nothing is asked of the provider.
 *
 * - It fits its places; pins that would overlap are one with their number (map-groups.ts), worked
 *   out again at each zoom. Tapping one zooms in on its places, or lists them when no zoom sets
 *   them apart.
 * - It never takes the page's scrolling: on a touch screen one finger scrolls the page and two
 *   move and zoom the map; with a mouse, dragging moves it and Ctrl+wheel zooms.
 * - Leaflet's stylesheet is not loaded: what is needed of it is in styles.css, in the app's colours.
 */
import * as L from "leaflet";
import { t } from "../shared/i18n";
import { DEFAULT_TILES_URL, formatLocation, mapUrl, type MapSource, type Place } from "../shared/location";
import { h } from "./dom";
import { groupNear } from "./map-groups";
import { knownMapsUrl } from "./maps";
import { icon, LOCATION_ICON } from "./header";
import { noteItem } from "./search-view";

const MAX_ZOOM = 19;
/** A single place, or several close together, are shown with the streets around them, no closer. */
const FIT_ZOOM = 15;
/** Room around the places, for the pins at the edges. */
const PADDING: [number, number] = [36, 36];

/** The popup's width, in pixels, and the room the zoom buttons take at the map's left. */
const POPUP_MIN = 200;
const POPUP_MAX = 320;
const ZOOM_BUTTONS = 60;
/** What the popup's list leaves of the map's height: the way to the maps app, the tip, the pin. */
const POPUP_REST = 124;
/** Its heading, the number of places, when there are several: a list cut between two rows would not show that it goes on. */
const POPUP_HEAD = 28;
/** Its list's least height: a row and a half, so it is seen to scroll. */
const LIST_MIN = 66;

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The provider's credit as Leaflet takes it, HTML: its text, with OpenStreetMap a link to its licence, as it asks. */
export function creditHtml(text: string): string {
  return escape(text).replace("OpenStreetMap", '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>');
}

/** Draws the map in `box`, once it has a size (a pane or a fold may hide it at first). */
export function drawMap(box: HTMLElement, places: readonly Place[], source: MapSource, open: "top" | "line"): void {
  let map: L.Map | null = null;
  new ResizeObserver(() => {
    if (!box.clientWidth || !box.clientHeight) return;
    if (map) map.invalidateSize({ animate: false });
    else map = create(box, places, source, open);
  }).observe(box);
}

function create(box: HTMLElement, places: readonly Place[], source: MapSource, open: "top" | "line"): L.Map {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canvas = h("div", { class: "map-canvas", role: "region", "aria-label": t("widgets.mapOf", { count: places.length }) });
  box.replaceChildren(canvas);
  // Plain wheel turns scroll the page: they stop here, before the map's own listener.
  box.addEventListener("wheel", (e) => !(e.ctrlKey || e.metaKey) && e.stopPropagation(), { capture: true, passive: true });
  const map = L.map(canvas, {
    zoomControl: false,
    attributionControl: false,
    dragging: !matchMedia("(pointer: coarse)").matches,
    maxZoom: MAX_ZOOM,
    trackResize: false,
    zoomAnimation: !still,
    fadeAnimation: !still,
    markerZoomAnimation: !still,
  });
  L.control.zoom({ zoomInTitle: t("widgets.zoomIn"), zoomOutTitle: t("widgets.zoomOut") }).addTo(map);
  L.control.attribution({ prefix: false }).addTo(map);
  // The provider's own colours turned dark with the theme (styles.css); others may be dark already.
  box.classList.toggle("map-darkens", source.tiles === DEFAULT_TILES_URL);
  L.tileLayer(source.tiles, {
    maxZoom: MAX_ZOOM,
    attribution: creditHtml(source.attribution),
    // OpenStreetMap refuses requests that do not say which site they are for.
    referrerPolicy: "strict-origin-when-cross-origin",
  }).addTo(map);

  const bounds = (list: readonly Place[]) => L.latLngBounds(list.map((p) => [p.lat, p.lon]));
  const pins = L.layerGroup().addTo(map);

  function drawPins(): void {
    pins.clearLayers();
    const zoom = map.getZoom();
    for (const group of groupNear(places, (p) => map.project([p.lat, p.lon], zoom))) {
      const first = group[0]!;
      const many = group.length > 1;
      const name = many ? t("count.places", { count: group.length }) : first.text || first.name;
      const marker = L.marker([first.lat, first.lon], {
        icon: L.divIcon({ className: many ? "map-pin map-pin-many" : "map-pin", html: many ? `<span>${group.length}</span>` : "<span></span>", iconSize: [44, 44], iconAnchor: many ? [22, 22] : [22, 38] }),
        title: name,
        riseOnHover: true,
      });
      marker.on("click", () => {
        const around = bounds(group);
        if (many && Math.min(map.getBoundsZoom(around, false, L.point(PADDING)), MAX_ZOOM) > map.getZoom()) map.fitBounds(around, { padding: PADDING });
        else {
          L.popup({
            closeButton: false,
            minWidth: POPUP_MIN,
            maxWidth: Math.max(POPUP_MIN, Math.min(POPUP_MAX, canvas.clientWidth - ZOOM_BUTTONS - 8)),
            // Beside the zoom buttons, never under them.
            autoPanPaddingTopLeft: [ZOOM_BUTTONS, 8],
            autoPanPaddingBottomRight: [8, 8],
            // Its tip just over the pin.
            offset: [0, many ? -26 : -40],
          })
            .setLatLng([first.lat, first.lon])
            .setContent(about(group, open, canvas.clientHeight))
            .openOn(map);
        }
      });
      // The first pins get their element only once the map is ready.
      marker.on("add", () => marker.getElement()?.setAttribute("aria-label", name));
      marker.addTo(pins);
    }
  }

  // Escape closes the popup from anywhere in the map, before it does anything else.
  canvas.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !canvas.querySelector(".leaflet-popup")) return;
    e.preventDefault();
    e.stopPropagation();
    map.closePopup();
    canvas.focus({ preventScroll: true });
  });
  map.on("zoomend", drawPins);
  map.fitBounds(bounds(places), { padding: PADDING, maxZoom: FIT_ZOOM, animate: false });
  if (!pins.getLayers().length) drawPins();
  return map;
}

/**
 * A pin's popup: a row for each place, as notes are listed everywhere else (the whole row opens the
 * note), scrolling when there are many; under them, once, the way to the maps app, as the places
 * of one popup are all in the same spot.
 */
function about(places: readonly Place[], open: "top" | "line", mapHeight: number): HTMLElement {
  const first = places[0]!;
  const many = places.length > 1;
  const height = mapHeight - POPUP_REST - (many ? POPUP_HEAD : 0);
  return h(
    "div",
    { class: "map-popup" },
    many && h("p", { class: "map-popup-count" }, t("count.places", { count: places.length })),
    h(
      "ul",
      { class: "item-list widget-list", style: `max-height: ${Math.max(LIST_MIN, height)}px` },
      ...places.map((p) => noteItem(p, p.text ? [document.createTextNode(p.text)] : [], open === "line" ? p.line : undefined)),
    ),
    h("a", { class: "map-popup-open", href: mapUrl(first, knownMapsUrl()), target: "_blank", rel: "noopener noreferrer", title: formatLocation(first) }, icon(LOCATION_ICON), t("widgets.openInMaps")),
  );
}
