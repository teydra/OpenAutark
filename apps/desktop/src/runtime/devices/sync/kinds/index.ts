// Every kind of the sync in its fixed order – what a line names is applied before it: users and devices, the
// tables in reference order and the read marks, then the secrets, settings and side pane, the plans' readings and logins
// (after their account rows), the data files' manifest, an agent's home project and browser sign-ins (after the agents'
// rows and agent.json, which name its homes and its project's path), the synced folders (a member before its files), the orders for
// plugins and what each PC says about its own, the push keys and subscriptions. A kind whose service
// this runtime lacks (a test's, a slim start) is left out. One list for the app (service.ts) and the tests.
// Owns: that order. Never: what a kind does (its own file).

import type { RuntimeServices } from '../../../contracts.ts';
import type { Numbers } from '../../../numbers/types.ts';
import type { FolderOptions } from '../../folders/service.ts';
import { modelRequestKind } from '../../../context/model-request.ts';
import { areaKind } from './area.ts';
import { browserKind } from './browser.ts';
import { calendarNoticedKind } from './calendar-noticed.ts';
import { calendarWriterKind } from './calendar-writer.ts';
import { callsClearedKind } from './calls-cleared.ts';
import { filesKind, type FileOptions } from './files.ts';
import { folderKinds } from './folders.ts';
import { homeKind, type HomeOptions } from './home.ts';
import type { Kind } from './kind.ts';
import { loginsKind, type LoginDeps } from './logins.ts';
import { numberKinds } from './numbers.ts';
import { pluginOrderKinds } from './plugin-orders.ts';
import { pushKinds, ringTokenKind } from './push.ts';
import { readingsKind } from './readings.ts';
import { rowKinds } from './rows.ts';
import { secretKind } from './secrets.ts';
import { settingsKind } from './settings.ts';
import { tabsKind } from './tabs.ts';
import { termsKind } from './terms.ts';

export interface KindOptions { files?: FileOptions; logins?: LoginDeps; home?: HomeOptions; folders?: FolderOptions }

export function syncKinds(s: RuntimeServices, numbers: Numbers, options: KindOptions = {}): Kind[] {
  const has = (service: keyof RuntimeServices) => Boolean((s as unknown as Record<string, unknown>)[service]);
  const sealing = typeof s.host?.decrypt === 'function';
  return [
    ...numberKinds(s, numbers),
    ...rowKinds(s), areaKind(s),
    ...(has('secrets') ? [secretKind(s)] : []),
    ...(has('settings') ? [settingsKind(s)] : []),
    ...(has('paths') ? [tabsKind(s)] : []),
    calendarWriterKind(s), calendarNoticedKind(s), callsClearedKind(s), termsKind(s),
    modelRequestKind(s),
    ...(has('accounts') ? [readingsKind(s), loginsKind(s, options.logins)] : []),
    ...(has('paths') ? [filesKind(s, options.files), homeKind(s, numbers, options.home)] : []),
    ...(has('paths') && sealing ? [browserKind(s)] : []),
    ...(has('paths') ? folderKinds(s, options.folders) : []),
    ...pluginOrderKinds(s, numbers),
    ...(sealing ? pushKinds(s) : []),
    ringTokenKind(s),
  ];
}
