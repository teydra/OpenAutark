// The About page's restore line, pure: what the last start did with a restore.
// Owns: that one line. Never: state or UI.

import type { RestoreStatus } from '../../shared/model/restore.ts';
import { fullDate } from '../lib/format.ts';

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
