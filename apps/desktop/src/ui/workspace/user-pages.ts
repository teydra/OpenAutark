// The views in <data>/pages as the window knows them: read when a pane shows, again after a reconnect while one shows,
// and kept current by 'pages.updated' (a sharedLoad, lib/use-load.ts).
// Owns: that list. Never: draws a page (PageView.tsx) or reads a file.

import { signal } from '@preact/signals';
import '../../shared/api/methods-pages.ts';
import type { PageInfo } from '../../shared/api/methods-pages.ts';
import { rpc } from '../lib/rpc.ts';
import { runOnOpen, sharedLoad } from '../lib/use-load.ts';

/** Undefined until the first answer. */
export const userPages = signal<PageInfo[] | undefined>(undefined);

export const userPagesLoad = sharedLoad('pages.list', () => {
  const off = rpc.on('pages.updated', (update) => { userPages.value = update.pages; });
  const end = runOnOpen(() => { rpc.call('pages.list').then((pages) => { userPages.value = pages; }, () => undefined); }, rpc.onOpen);
  return () => { off(); end(); };
});
