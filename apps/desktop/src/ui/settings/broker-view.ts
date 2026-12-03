// Owns: what Settings' desktop broker row says for each state main reports (main/broker-setup.ts). Never: renders or
// calls anything; shows a row where there is nothing to set up.

import type { BrokerStatus } from '../../shared/api/desktop.ts';

export interface BrokerRowView {
  label: string;
  hint: string;
  /** None where nothing can be set up from here (the broker serves another Windows user). */
  button?: string;
  /** Autark's dialog or the Windows prompt is open: the button rests. */
  busy: boolean;
}

/** The row while the broker is missing or its setup is under way; null: no row (not a Windows install, set up, or not read yet). */
export function brokerRowView(status: BrokerStatus | undefined): BrokerRowView | null {
  // 03.12.2026 (0.3.29): on a second Windows account of a PC whose broker another user set up – a plain fact, no button,
  // never a second setup (Mika's sandbox: it said "Broker not set up" and offered "Set up").
  if (status?.state === 'other-user') {
    return { label: 'Broker belongs to another Windows user of this PC', hint: 'It serves the Windows user who set it up. Agents in this Windows account work without the lock screen and Windows prompts.', busy: false };
  }
  if (status?.state !== 'missing' && status?.state !== 'asking' && status?.state !== 'waiting') return null;
  // What it is for, not what fails now: after an update an older broker may still serve. The settings' punctuation: one
  // sentence without a final period, several with one each.
  // 02.12.2026 (0.3.28): an older broker that still runs after an update is "Broker update available", not "not set up".
  const purpose = 'Lets agents in Trust AI mode operate the lock screen and Windows prompts';
  const hint = status.state === 'asking' ? 'Answer in the Autark dialog'
    : status.state === 'waiting' ? 'Allow the Windows prompt. If it blinks in the taskbar, click it.'
    : status.why === 'failed' ? `${status.older ? 'Update' : 'Setup'} failed. ${purpose}.`
    : purpose;
  return status.older
    ? { label: 'Broker update available', hint, button: 'Update', busy: status.state !== 'missing' }
    : { label: 'Broker not set up', hint, button: 'Set up', busy: status.state !== 'missing' };
}
