# Known issues

Bugs that are understood well enough to describe but not fixed yet. Remove an entry when it is fixed, and record the fix in [decisions.md](decisions.md) if it involved a decision.

## Formatting toolbar too tall on Android (2026-11-26)

**Symptom.** While editing on the developer's Android phone (Chrome), the formatting toolbar at the bottom of the screen looks about twice its intended height. It no longer flickers or moves while scrolling. In Chrome's phone emulation on a desktop it is the right height (53px: 44px buttons plus padding), so the problem only shows on a real device.

**Earlier behaviour,** with the first versions: the extra height appeared after closing the keyboard; scrolling up removed it, scrolling down kept it.

**Already tried, without fixing it** (see "Phone formatting toolbar" in [decisions.md](decisions.md)):

1. Toolbar with `position: fixed; bottom: 0`, moved above the keyboard with the VisualViewport API.
2. Recomputing that offset on every resize and scroll of the window and the visual viewport.
3. Tracking the keyboard on iOS only; Android relies on `interactive-widget=resizes-content`.
4. Removing `viewport-fit=cover` (first from script, then from index.html), suspecting the gesture bar's `env(safe-area-inset-bottom)`.
5. Editing as a fixed column (top bar, scrolling note, toolbar in normal flow), which fixed the flicker.
6. Pinning that column with `top: 0; bottom: 0` instead of `height: 100%`, suspecting Chrome's address-bar-shown percentage heights.

**Next steps.**

* Get a screenshot of the problem, to tell whether the extra space is the toolbar's own grey background (padding or a taller box) or an empty strip below it (the column ending too early).
* Measure on the device: add a temporary readout (development builds only) of `innerHeight`, `visualViewport.height`, the toolbar's and the column's bounding boxes and the computed `env(safe-area-inset-bottom)`, or use Chrome remote debugging (`chrome://inspect`) from a computer.
* Check the phone's settings that change the bottom of the screen: gesture navigation or buttons, Chrome's address bar at the bottom, display size and font size.
