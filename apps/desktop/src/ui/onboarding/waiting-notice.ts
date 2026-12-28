// The status line's line on a PC that joined a company and has none of its agents yet: they come from the company's other
// PCs, and one of those can be off for days. The line names them and lets the person start without them.
// Owns: that list, this notice and its registration (shell/StatusLine.tsx registerShellNotices). Never: decides which PCs
// they are (runtime/devices/agents-come.ts).

import { effect } from '@preact/signals';
import { userHomes } from '../../shared/model/my-id.ts';
import '../../shared/model/onboarding.ts'; // onboarding.waiting (module augmentation)
import { agents, loaded } from '../lib/store.ts';
import { liveList } from '../lib/use-load.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice } from '../shell/notices.ts';
import { startWithoutThem } from './first-run.ts';

const waiting = liveList<'onboarding.waiting', string>({ method: 'onboarding.waiting', read: (answer) => answer.pcs, reread: ['device.upserted'] });

export function waitingNotice(pcs: readonly string[], start: () => unknown): Notice | null {
  if (!pcs.length) return null;
  const last = pcs[pcs.length - 1];
  const names = pcs.length > 1 ? `${pcs.slice(0, -1).join(', ')} or ${last}` : last;
  return {
    id: 'agents-come', tone: 'info', priority: NOTICE_PRIORITY.setup, whole: true,
    text: `Waiting for your agents from ${names}. They come as soon as that PC is online. If you start without them, you may have two Managers later.`,
    actions: [{ label: 'Start without them', run: start }],
  };
}

/** Registers the line (once per app start); returns the function that removes it. The list is read only while no agent is here. */
export function registerWaitingNotice(): () => void {
  if (!userHomes.on) return () => {};
  const none = () => loaded.value && agents.value.length === 0;
  const offs = [
    effect(() => (none() ? waiting.hold() : undefined)),
    registerNotice(() => (none() ? waitingNotice(waiting.items.value, startWithoutThem) : null)),
  ];
  return () => { for (const off of offs) off(); };
}