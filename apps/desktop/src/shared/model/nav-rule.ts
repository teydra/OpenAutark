// The one rule for a move of a guarded browser tab – Secure mode with the web not open everywhere: the security gate
// checks the site of each browser.open, but a click, a form, the page's own script or a server redirect moves a tab
// without a call the gate sees. Both guards ask this rule for every top-level navigation: the agents' own browsers
// (runtime/browser/nav-guard.ts) and a side tab an agent drives (main/side-driver/guard.ts). A move goes through only
// - when it reaches no site (about:, data:, blob:),
// - to the site of an open running now – for that call only: "Allow once" is one call, not the session (SitePasses),
// - within the site the tab already shows (or a subdomain of it) – like a step in an open tab,
// - to a site open without asking (the chosen sites, their subdomains with them).
// Anything else is held back, and the agent's next answer names the site (heldMoveText).
// Owns: heldMove and SitePasses. Never: asks the person (the gate does), reads settings or touches a page.

import { siteListed, siteOfUrl } from './security-settings.ts';

/** What the rule knows of one tab at one move. */
export interface NavCheck {
  /** The sites of the opens running now. */
  passes: readonly string[];
  /** The site the tab shows now ('' when none). */
  shown: string;
  /** True when the agent reaches `site` without asking. */
  open(site: string): boolean;
}

/** The site a top-level move to `url` is held back from; undefined: it goes through. */
export function heldMove(url: string, check: NavCheck): string | undefined {
  const site = siteOfUrl(url);
  if (!site) return undefined; // about:, data:, blob: – no site reached
  if (siteListed(check.passes, site)) return undefined; // the open running now
  if (check.shown && siteListed([check.shown], site)) return undefined; // within the site the tab shows
  if (check.open(site)) return undefined;
  return site;
}

/** The sites of the opens running now, counted per site: each one passes for its own open only. */
export class SitePasses {
  private readonly counts = new Map<string, number>();

  /** The sites open for an open running now. */
  sites(): string[] { return [...this.counts.keys()]; }

  get size(): number { return this.counts.size; }

  /** Opens `url`'s site for the open running now; the returned call closes it again (once). */
  pass(url: string): () => void {
    const site = siteOfUrl(url);
    if (!site) return () => undefined;
    this.counts.set(site, (this.counts.get(site) ?? 0) + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = (this.counts.get(site) ?? 1) - 1;
      if (left > 0) this.counts.set(site, left); else this.counts.delete(site);
    };
  }

  clear(): void { this.counts.clear(); }
}
