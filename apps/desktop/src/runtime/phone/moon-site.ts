// Where a saved login would go on this screen of a phone: the site a browser shows, or the app itself.
// Owns: which browser keeps its address in which field, and reading the site from there – never from the page, which can write
// any address it likes. In doubt the answer is '' (unknown), and an unknown place gets no login.
// Never: decides which login fits (moonwalk/saved-logins.ts) or fills one (moon-run.ts).

import type { MoonNode, MoonScreen } from './moon-touch.ts';

/** The id of the address field, by browser. */
const BARS: Readonly<Record<string, readonly string[]>> = {
  url_bar: [
    'com.android.chrome', 'com.chrome.beta', 'com.chrome.dev', 'com.chrome.canary', 'org.chromium.chrome',
    'com.microsoft.emmx', 'com.microsoft.emmx.beta', 'com.microsoft.emmx.dev', 'com.microsoft.emmx.canary',
    'com.brave.browser', 'com.brave.browser_beta', 'com.brave.browser_nightly', 'com.vivaldi.browser', 'com.vivaldi.browser.snapshot',
    'com.ecosia.android', 'com.kiwibrowser.browser', 'app.vanadium.browser', 'org.cromite.cromite', 'com.naver.whale',
  ],
  mozac_browser_toolbar_url_view: [
    'org.mozilla.firefox', 'org.mozilla.firefox_beta', 'org.mozilla.fenix', 'org.mozilla.fennec_fdroid',
    'org.mozilla.focus', 'org.mozilla.focus.beta', 'org.mozilla.klar',
  ],
  location_bar_edit_text: ['com.sec.android.app.sbrowser', 'com.sec.android.app.sbrowser.beta'],
  url_field: ['com.opera.browser', 'com.opera.browser.beta', 'com.opera.mini.native', 'com.opera.mini.native.beta'],
  addressbarEdit: ['com.opera.gx', 'com.opera.touch'],
  omnibarTextInput: ['com.duckduckgo.mobile.android'],
  url: ['com.android.browser'],
};

const BAR_OF = new Map(Object.entries(BARS).flatMap(([id, apps]) => apps.map((app) => [app, id] as const)));

/** An address as a browser shows it, with or without https:// and what follows the host. A name before an @ is no host. */
const ADDRESS = /^(?:https?:\/\/)?([^\s/?#@:…]+\.[^\s/?#@:…]+)(?::\d+)?(?:[/?#]|$)/i;

/** The host in the text of an address field; '' for a search, a shortened address or a page of the browser itself. */
export function hostInBar(text: string): string {
  const host = ADDRESS.exec(text.trim())?.[1];
  if (!host) return '';
  try {
    return new URL(`https://${host}`).hostname;
  } catch {
    return '';
  }
}

/** Whether this row is, or lies in, the page of a WebView. */
export function inPage(nodes: readonly MoonNode[], row: number): boolean {
  for (let node = nodes[row]; node; node = nodes[node.parent]) if (node.cls === 'WebView') return true;
  return false;
}

/** The row of a browser's own address field; -1 in any other app, and where there is none or more than one. */
export function barOn({ nodes, pkg }: Pick<MoonScreen, 'nodes' | 'pkg'>): number {
  const id = `${pkg}:id/${BAR_OF.get(pkg)}`;
  const found = nodes.flatMap((node, row) => (node.id === id && !inPage(nodes, row) ? [row] : []));
  return found.length === 1 ? found[0]! : -1;
}

/** The host of the page a browser shows, `app:<package>` in any other app, '' where it can't be told for sure. */
export function siteOn(screen: MoonScreen): string {
  const { nodes, pkg } = screen;
  if (!pkg || screen.locked) return '';
  if (!BAR_OF.has(pkg)) return `app:${pkg}`;
  if (!nodes.some((node) => node.cls === 'WebView')) return '';
  const bar = nodes[barOn(screen)];
  // While it is written in, it holds what is typed and not where the page is.
  return bar && !bar.focused ? hostInBar(bar.text ?? '') : '';
}

/** The number of the page a browser shows: of the first WebView, or of the one right in it (Android's view around the page). The app compares
 *  the same one right before it fills (MoonStep.java page). */
export function pageOn(nodes: readonly MoonNode[]): number | undefined {
  const first = nodes.findIndex((node) => node.cls === 'WebView');
  const next = nodes[first + 1];
  return (first >= 0 && next?.cls === 'WebView' && next.parent === first ? next : nodes[first])?.doc;
}

/** The address can be ahead of the page: a browser may show the new one while the old page, with its form, still stands there until the
 *  new site answers. So a page keeps the host it was first seen with, and only while the address says that one is the place known. */
export class Pages {
  private readonly hosts = new Map<number, string>();

  /** Every reading of a job goes through here, or a page could first be seen under the address of the next. */
  seen(screen: MoonScreen): void {
    const page = pageOn(screen.nodes);
    if (page !== undefined && BAR_OF.has(screen.pkg) && barOn(screen) >= 0 && !this.hosts.has(page)) this.hosts.set(page, siteOn(screen));
  }

  /** As siteOn; '' also for a page that came under another address, and from an app too old to number its pages. */
  site(screen: MoonScreen): string {
    const host = siteOn(screen);
    if (!BAR_OF.has(screen.pkg)) return host;
    const page = pageOn(screen.nodes);
    return page !== undefined && this.hosts.get(page) === host ? host : '';
  }
}

/** Whether a login may go into this row: in a browser only in the page, in an app never in a page it shows, which could be any site's. */
export function takesLogin(screen: MoonScreen, row: number): boolean {
  return !!screen.nodes[row] && inPage(screen.nodes, row) === BAR_OF.has(screen.pkg);
}
