// Owns: the Settings catalog's Connected badge. Never: decides how to connect to an app.

import type { CatalogEntry } from '../../shared/model/apps-catalog.ts';

/** An app of this entry exists already: the connected app's address is the entry's host. */
export function catalogConnected(entry: Pick<CatalogEntry, 'url'>, addresses: readonly string[]): boolean {
  return addresses.includes(new URL(entry.url).host);
}
