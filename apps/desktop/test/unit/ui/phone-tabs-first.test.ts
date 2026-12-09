// A phone reads its PC's side pane only once its own pane opens – often by the very tap on a file in a chat
// (src/ui/workspace/phone-tabs.ts with pages.ts). The PC's answer arrives after that tab was opened: it stays, shown,
// beside the PC's tabs, and goes to the PC like any tab opened here. Regression: the answer replaced it with "New tab".
// Owns: these assertions only. Never: a real PC, a socket or a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PaneTabs } from '../../../src/shared/api/methods-tabs.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { SideSpaces } from '../../../src/shared/api/workspace-browser.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import * as pages from '../../../src/ui/workspace/pages.ts';
import { watchPhoneTabs } from '../../../src/ui/workspace/phone-tabs.ts';

const notes = { id: 'notes:1.1.1', panel: 'notes', conversationId: '1.1.1' };
const pc: SideSpaces = { '1.1.1': { shown: notes.id, tabs: [notes] } };
const sets: Array<{ spaces: SideSpaces; closed: string[] }> = [];
Object.assign(rpc, {
  call: async (method: string, params?: unknown) => {
    if (method === 'tabs.get') return { device: 'dev_pc', spaces: structuredClone(pc) } satisfies PaneTabs;
    if (method === 'tabs.set') sets.push(params as { spaces: SideSpaces; closed: string[] });
    return { ok: true };
  },
  on: () => () => undefined,
  onOpen: () => () => undefined,
});
rpc.status.value = 'open';
session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] } as unknown as SessionInfo;

test('a video tapped before the PC\'s tabs arrived stays shown and goes to the PC', async () => {
  pages.openVideo({ conversationId: '1.1.1', fileId: 'a'.repeat(64) }, '1.1.1');
  const video = pages.shownOf('1.1.1');
  watchPhoneTabs(); // the pane mounts: now the PC is asked
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(pages.tabsOf('1.1.1').map((tab) => tab.id), [notes.id, video]);
  assert.equal(pages.shownOf('1.1.1'), video, 'what the person tapped is what shows');
  assert.deepEqual(sets.at(-1)?.spaces['1.1.1']?.tabs.map((tab) => tab.id), [notes.id, video]);
});
