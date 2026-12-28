// The ONE menu of a split (the sidebar's split rows, a split row in a chat, the split's page name, its line in the chat's
// work view): Open · Write to it · Stop. The last two show while the part has not settled: what the person writes goes to
// that part alone (splits.note, 27.12.2026), and only it stops. Text only.
// Owns: the items and what they send. Never: draws the menu (lib/context-menu.tsx) or merges a part's branch.

import type { MenuSection } from '../lib/popover.tsx';
import type { SplitView } from '../../shared/model/splits.ts';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { askText } from '../lib/dialog.tsx';
import { pushToast, toastError } from '../lib/toasts.ts';
import { applyGroup } from './split-model.ts';
import { isSettled } from './split-text.ts';

async function stopSplit(split: Pick<SplitView, 'id'>): Promise<void> {
  try {
    await rpc.call('splits.stop', { id: split.id });
    applyGroup((await rpc.call('splits.get', { id: split.id })).group); // its new status, also where no split event reaches this window
  } catch (error) {
    toastError(error, 'Could not stop the split');
  }
}

/** The person's own words to one part, and when it reads them. */
export async function writeToSplit(split: Pick<SplitView, 'id' | 'title'>): Promise<void> {
  const text = await askText({ title: `Write to “${split.title}”`, label: 'Only this part reads it', confirmLabel: 'Send' });
  if (!text) return;
  try {
    const { when } = await rpc.call('splits.note', { id: split.id, text });
    pushToast({ title: 'Sent', body: `${split.title}: ${when}.` });
  } catch (error) {
    toastError(error, 'It was not sent');
  }
}

export function splitMenu(split: Pick<SplitView, 'id' | 'agentId' | 'title' | 'status'>): MenuSection[] {
  const works = !isSettled(split.status);
  return [{ items: [
    { label: 'Open', onSelect: () => go.split(split.agentId, split.id) },
    ...(works && can('splits.note') ? [{ label: 'Write to it', onSelect: () => void writeToSplit(split) }] : []),
    ...(works ? [{ label: 'Stop', danger: true, onSelect: () => void stopSplit(split) }] : []),
  ] }];
}
