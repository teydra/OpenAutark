// The guest page's own way to the public relays (29.12.2026): each try to join gets a fresh Finder, which ends with it.
//   new GuestRoom(browserMedia(), redraw, pageFinder)
// A page cannot read a relay's `Date` header, so where the clock is in doubt it asks the static page it came from for its own.
// Owns: what a browser tab gives a Finder. Never: whom it looks for (guest-endpoint.ts), the app's own lines (runtime/devices/lines.ts).
import { Finder } from '../../shared/link/find/finder.ts';
import type { World } from '../../shared/link/find/line.ts';
import relays from '../../shared/link/find/relays-v1.json' with { type: 'json' };
import { webDial } from '../../shared/link/find/web.ts';

const world: World = {
  dial: webDial,
  timers: { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) },
  now: () => Date.now(),
  async date() {
    const { headers } = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' });
    const at = Date.parse(headers.get('date') ?? '');
    return Number.isNaN(at) ? undefined : Math.floor(at / 1000);
  },
};

let latest: Finder | undefined;
/** Another network, or a phone taken out of the pocket: lines that died unnoticed are made anew. */
const renew = (): void => { if (document.visibilityState === 'visible') latest?.renew(); };

export function pageFinder(): Finder {
  if (!latest) {
    addEventListener('online', renew);
    document.addEventListener('visibilitychange', renew);
  }
  return latest = new Finder(world, relays);
}
