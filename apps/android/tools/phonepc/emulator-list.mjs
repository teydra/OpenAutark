// Owns: which way a finger scrolls on while the line it looks for is not on the screen. Never: a device or adb (emulator-phone.mjs).

/** Asked after each look that did not show the line, with the words on the screen: 0 to only look again, 1 to scroll further down, -1 back up.
 *  A screen still being drawn is not scrolled: Android's list of services came a second after the first look, its top entry went off the
 *  screen with that swipe, and a search that only goes down never saw it (1.1.2027). Where a swipe moves nothing, the list ends: back again. */
export function scroller() {
  let before, way = 1, swiped = false;
  return (words) => {
    const same = words === before;
    before = words;
    if (!same && !swiped) return 0;
    if (same && swiped) way = -way;
    swiped = true;
    return way;
  };
}
