// Two small facts of the devices wiring (devices/connect.ts), pure so a test pins them (B-084): which host power events
// send this PC to the meeting server at once, and the notice of a pairing request with the place a tap on it opens.
// Owns: the event list and the notice text with its route. Never: sends, dials, or decides about a request.

import type { NotificationInput } from '../contracts.ts';
import type { PowerEvent } from '../../shared/api/host-bridge.ts';
import type { RemoteIncoming } from '../../shared/model/remote.ts';

/** Back from sleep, unlocked, or back online (a PC that lost the internet is at the meeting server again at once). */
export const nudgesMeeting = (event: PowerEvent): boolean => event === 'resume' || event === 'unlock' || event === 'online';

/** Where a tap on a pairing request's notice lands: the accept rows in Settings › Devices (ui/lib/router.ts). */
export const DEVICES_ROUTE = '#/settings/devices';

/** The notice for a pairing request; `route` rides along on the 'notify' event and to the push channels (spread as is). */
export function connectNotice(view: RemoteIncoming): NotificationInput & { route: string } {
  // without the server nobody knows who asks until the four digits are right: the notice names no one
  if (view.typed === 'digits') return { kind: 'important', title: 'Somebody wants to join', body: 'Type the four digits the new device shows: Settings › Devices.', route: DEVICES_ROUTE };
  const what = view.deviceKind === 'pc' ? view.name : `The ${view.deviceKind === 'phone' ? 'phone' : 'browser'} ${view.name}`;
  const as = view.kind === 'personal' && view.user ? `As ${view.user.name}'s device. ` : view.kind === 'company' ? 'As a device of the company. ' : '';
  return {
    kind: 'important', title: `${what} asks to join`,
    body: `${as}${view.typed === 'accept' ? 'To accept, open Settings › Devices.' : 'To accept, type the code it shows in Settings › Devices.'}`,
    route: DEVICES_ROUTE,
  };
}
