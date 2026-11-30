// Every kind of the version-vector sync in its fixed order – what a unit names arrives before it: users and devices, the
// tables in reference order and the read marks, the agents' records (after their agents and chats), then the secrets, settings and side pane, the plans' readings and logins
// (after their account rows), the data files' manifest, the push keys and subscriptions. A kind whose service this
// runtime lacks (a test's, a slim start) is left out. One list for the app (service.ts) and the tests.
// Owns: that order. Never: what a kind does (its own file).

import type { RuntimeServices } from '../../../contracts.ts';
import type { Numbers } from '../../../numbers/types.ts';
import { filesKind, type FileOptions } from './files.ts';
import type { Kind } from './kind.ts';
import { loginsKind, type LoginDeps } from './logins.ts';
import { numberKinds } from './numbers.ts';
import { pushKinds } from './push.ts';
import { readingsKind } from './readings.ts';
import { recordKind, type Note } from './record.ts';
import { rowKinds } from './rows.ts';
import { secretKind } from './secrets.ts';
import { settingsKind } from './settings.ts';
import { tabsKind } from './tabs.ts';

/** `note`: the line an agent reads at its next turn (agents/move.ts noteMove) – when its record merged two devices' work. */
export interface KindOptions { files?: FileOptions; logins?: LoginDeps; note?: Note }

export function syncKinds(s: RuntimeServices, numbers: Numbers, options: KindOptions = {}): Kind[] {
  const has = (service: keyof RuntimeServices) => Boolean((s as unknown as Record<string, unknown>)[service]);
  return [
    ...numberKinds(s, numbers),
    ...rowKinds(s),
    recordKind(s, options.note),
    ...(has('secrets') ? [secretKind(s)] : []),
    ...(has('settings') ? [settingsKind(s)] : []),
    ...(has('paths') ? [tabsKind(s)] : []),
    ...(has('accounts') ? [readingsKind(s), loginsKind(s, options.logins)] : []),
    ...(has('paths') ? [filesKind(s, options.files)] : []),
    ...(typeof s.host?.decrypt === 'function' ? pushKinds(s) : []),
  ];
}
