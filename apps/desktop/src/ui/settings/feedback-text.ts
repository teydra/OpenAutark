// The About page's restore line, pure: what the last start did with a restore.
// Owns: that one line. Never: state or UI.

import type { RestoreStatus } from '../../shared/model/restore.ts';
import { fullDate } from '../lib/format.ts';
import { plural } from './company-actions.ts';

/** What the last start did with a restore, in one line. */
export function lastRestoreText(last: NonNullable<RestoreStatus['last']>, when: (at: number) => string = fullDate): string {
  if (!last.ok) return `Last restore was not applied (${when(last.at)}): ${last.error ?? 'the data stayed as it was'}`;
  const { accounts = 0, secrets = 0, devices = 0, homes = 0 } = last.reentry ?? {};
  const again = [accounts && plural(accounts, 'sign-in'), secrets && plural(secrets, 'secret'),
    devices && `${plural(devices, 'link')} to pair`, homes && plural(homes, 'home project')].filter(Boolean);
  return `Opened ${when(last.at)} from the backup ${last.from}${again.length ? ` · to set up again: ${again.join(', ')}` : ''}`;
}
