// Two small facts of the devices wiring (devices/connect.ts), pure so a test pins them (B-084): which host power events
// send this PC to the meeting server at once, and the notice of a pairing request with the place a tap on it opens. The
// notice names the request's code for the person, who compares it; a session that is not the person (an agent's `wf`)
// hears it without (withoutJoinCode, rpc/join-codes.ts – 2.1.82).
// Owns: the event list and the notice text with its route, with and without the code. Never: sends, dials, or decides
// about a request.

import type { NotificationInput } from '../contracts.ts';
import type { PowerEvent } from '../../shared/api/host-bridge.ts';
import type { RemoteIncoming } from '../../shared/model/remote.ts';

/** Back from sleep, unlocked, or back online (a PC that lost the internet is at the meeting server again at once). */
export const nudgesMeeting = (event: PowerEvent): boolean => event === 'resume' || event === 'unlock' || event === 'online';

/** Where a tap on a pairing request's notice lands: the accept rows in Settings › Devices (ui/lib/router.ts). */
export const DEVICES_ROUTE = '#/settings/devices';
/** Where the code starts in the notice's title (withoutJoinCode cuts there). */
const CODE_MARK = ' · code ';

/** The notice for a pairing request; `route` rides along on the 'notify' event and to the push channels (spread as is). */
export function connectNotice(view: RemoteIncoming): NotificationInput & { route: string } {
  const what = view.deviceKind === 'pc' ? view.name : `The ${view.deviceKind === 'phone' ? 'phone' : 'browser'} ${view.name}`;
  const as = view.kind === 'personal' && view.user ? `As ${view.user.name}'s device. ` : view.kind === 'company' ? 'As a device of the company. ' : '';
  return {
    kind: 'important', title: `${what} asks to join${CODE_MARK}${view.code}`,
    body: `${as}Accept in Settings › Devices if ${view.deviceKind === 'pc' ? view.name : 'it'} shows the same code.`,
    route: DEVICES_ROUTE,
  };
}

/** A pairing request's notice without its code (any other notice as it is): the title ends before the code. */
export function withoutJoinCode<T extends { route?: unknown; title?: unknown }>(notice: T): T {
  if (notice.route !== DEVICES_ROUTE || typeof notice.title !== 'string') return notice;
  const at = notice.title.lastIndexOf(CODE_MARK);
  return at < 0 ? notice : { ...notice, title: notice.title.slice(0, at) };
}
