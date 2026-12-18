// The open-browser list of agents' own browsers, read by a browser to-do (tasks/BrowserTodo.tsx).
// browser.list (session.can); a sharedLoad (lib/use-load.ts) of the views that show it: read when the first one shows,
// again after a reconnect while one shows, and it follows browser.sessions.
// Owns: the list. Never: runs a feed of its own (browser-feed.ts) or draws anything.

import { signal } from '@preact/signals';
import type { BrowserSessionInfo } from '../../shared/model/browser.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { runOnOpen, sharedLoad } from '../lib/use-load.ts';
import { mergeLocal } from './browser-feed.ts';

/** Open agent browsers (browser.list), kept current. */
export const browserSessions = signal<BrowserSessionInfo[]>([]);

export function refreshBrowserSessions(): void {
  if (!can('browser.list')) return;
  rpc.call('browser.list').then((list) => { browserSessions.value = list; }).catch(() => undefined);
}

/** Keeps browserSessions current while a view that shows it holds it. */
export const browserSessionsLoad = sharedLoad('browser.list', () => {
  const off = rpc.on('browser.sessions', ({ open }) => { browserSessions.value = mergeLocal(browserSessions.value, open); });
  const end = runOnOpen(refreshBrowserSessions, rpc.onOpen);
  return () => { off(); end(); };
});
