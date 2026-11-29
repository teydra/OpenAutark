// The words of Settings › Feedback and of the About page's restore line, pure: what happens to a report written here,
// what the last start did with a restore.
// Owns: these texts. Never: RPC or rendering.

import type { RestoreStatus } from '../../shared/model/restore.ts';
import { fullDate } from '../lib/format.ts';

/** What happens to a report written here, in one line: every device encrypts and sends its own (Einfach-Runde 29.11.2026). */
export function reportsHint(): string {
  return 'Reports are encrypted on this device and sent straight to the Teydra team. Only the team can read them.';
}

/** What the last start did with a restore, in one line. */
export function lastRestoreText(last: NonNullable<RestoreStatus['last']>, when: (at: number) => string = fullDate): string {
  if (!last.ok) return `Last restore was not applied (${when(last.at)}): ${last.error ?? 'the data stayed as it was'}`;
  const again = last.reentry ? [
    last.reentry.accounts ? `${last.reentry.accounts} sign-in${last.reentry.accounts === 1 ? '' : 's'}` : '',
    last.reentry.secrets ? `${last.reentry.secrets} secret${last.reentry.secrets === 1 ? '' : 's'}` : '',
    last.reentry.devices ? `${last.reentry.devices} link${last.reentry.devices === 1 ? '' : 's'} to pair` : '',
    last.reentry.homes ? `${last.reentry.homes} home project${last.reentry.homes === 1 ? '' : 's'}` : '',
  ].filter(Boolean) : [];
  return `Restored ${when(last.at)} from ${last.from}${again.length ? ` · to set up again: ${again.join(', ')}` : ''}`;
}
