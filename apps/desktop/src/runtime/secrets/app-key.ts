// Keys the app itself holds for one agent (owner 24.12.2026, GOTCHA: an agent has its key at once, kept "separat von einem
// normalen Key"). Such an entry is no secret of the catalog: its handle opens nothing, for nobody. The app makes it, and only
// the vault's ownKey (service.ts) reads it, by the agent it belongs to and never by an id somebody names – so one agent
// cannot use another's, and none can send its own elsewhere. The person sees it in Settings › Secrets, may rename or delete
// it (the app then makes a new one), and it travels to their other PCs like every entry (devices/sync/kinds/secrets.ts).
// Owns: the kind, the id of such an entry and the two refusals. Never: reads, makes or sends a value.

import { WorkforceError } from '../../shared/errors.ts';
import { handleFor } from './redact.ts';

export const APP_KEY = 'app-key';

/** The entry that holds `agentId`'s key for `service` (an agent's id has dots, a handle has none). */
export const appKeyId = (service: string, agentId: string): string => `${service}-${agentId.replace(/[^A-Za-z0-9_-]/g, '-')}`;

/** Why the handle of such a key opens nothing (use() and, before a call is asked about, judgeHandles). */
export const appKeyRefusal = (id: string): string =>
  `${handleFor(id)} is held by the app for one agent: the app adds it itself where it belongs, and its handle works nowhere.`;

export function refuseAppKey(kind: string, id: string): void {
  if (kind === APP_KEY) throw new WorkforceError('forbidden', appKeyRefusal(id));
}

/** Only the app makes such an entry, fills it or changes its kind; its name, purpose, route and tags stay everyone's to edit. */
export function keepAppKey(held: string | undefined, input: { kind: string; value?: string }): void {
  if (held !== APP_KEY && input.kind !== APP_KEY) return;
  if (held !== input.kind || input.value) throw new WorkforceError('bad_request', 'The app makes and holds this kind of key itself: here only its name and purpose change.');
}
