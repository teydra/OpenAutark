// The start notice in the window (23.10.2026; read-only since 20.12.2026, D2): after every (re)connect of the
// desktop window the runtime is asked whether it could open the company (repair.state – a normal runtime answers
// active: false). While it could not, App.tsx shows the notice instead of the shell; when the runtime restarts by
// itself (keyring ready, crash-loop pause over), the window reconnects and the next answer decides again.
// Owns: the repairState signal. Never: a timer or polling, an action on the data, or a call from a phone/browser.

import { signal } from '@preact/signals';
import type { RepairState } from '../../shared/model/repair.ts';
import { platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';

/** The runtime's answer to repair.state after the last connect (null before it, or when it failed). */
export const repairState = signal<RepairState | null>(null);

let started = false;

export function startRepairWatch(): void {
  if (started || platform !== 'desktop') return;
  started = true;
  rpc.onOpen(() => {
    void rpc.call('repair.state').then((state) => { repairState.value = state; }).catch(() => { repairState.value = null; });
  });
}
