// Whether a link of a dashboard may open. An address of this app always may. A website may at once for a dashboard with
// internet; one without it could send out what it reads inside an address, so there it takes the
// person's own click in it (workspace/frame-click.ts).
// Owns: this rule and its words. Never: opens anything (workspace/page-links.ts).

import type { PluginInfo } from '../../shared/api/methods-plugins.ts';

export const LINK_NEEDS_CLICK = 'A dashboard without internet opens a website only right after the person clicked in it.';

export function mayOpenLink(link: { inApp: boolean; plugin: Pick<PluginInfo, 'internet' | 'internetHeld'>; clicked: boolean }): boolean {
  return link.inApp || link.clicked || (link.plugin.internet && !link.plugin.internetHeld);
}
