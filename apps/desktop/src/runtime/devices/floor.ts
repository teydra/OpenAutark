// identity-sync P2 (30.11.2026): the version floor – one check at the hello instead of compatibility branches spread
// through sync, files, tools and the interface ("no extra logic for people on an old version – then they simply update").
// Hello and welcome carry the link protocol (handshake.ts LINK_PROTOCOL; none sent = 1). A linked PC below LINK_FLOOR
// still completes the handshake – it cannot do otherwise – but its link is an update-only link (mesh.ts): it does not
// count as online (no sync, no tools), only the methods registered with `floor` pass in either
// direction – ping, device.caps (so its own updater sees this PC's newer version and checks at once), device.addresses,
// device.bye, system.update (an update can still be asked for from here) and system.wake – and every other call either way is
// refused with the text below. Settings › Devices, devices.list and STATUS.md name the PC and its version
// (Device.outdated). Raised with the change that drops what an older PC needs; phone apps send `p` from this release on
// and are not held to the floor yet (their own updater runs on the store's pace).
// Owns: the floor number, the test and the words. Never: closes a link, or decides which methods pass (mesh.register).

import { WorkforceError } from '../../shared/errors.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import type { PeerVersion } from '../../shared/link/index.ts';

/**
 * A linked PC below this protocol links only for its update. 2: the identity-sync rebuild (the release after 0.3.23);
 * 4 (23.1.110, 11.12.2026): a change carries the picture it was made on – an older PC's change would count as made on
 * its own time and roll back what the others changed while it was away; 5 (18.12.2026): both sides say whose the two
 * devices are and who is a CEO before anything private goes (sync/serve.ts Who) – an older PC does not, and could send a
 * person's private work to a device that was given to someone else.
 */
export const LINK_FLOOR = 5;

/** True when the other side of a link is below the floor. */
export const belowFloor = (peer: PeerVersion | undefined): boolean => (peer?.p ?? 1) < LINK_FLOOR;

/** A PC that only our meeting server can bring together with this one: it does not know the public relays yet (rendezvous/meet.ts). */
export const needsServer = (peer: PeerVersion): boolean => peer.p < 6;

const versionText = (version: string | undefined) => (version ? `Autark ${version}` : 'an older Autark');

/** This PC's words for a linked PC below the floor (Settings › Devices, devices.list, STATUS.md, a refused call). */
export function outdatedText(name: string, version: string | undefined): string {
  const pc = plainLabel(name) || 'That PC';
  return `${pc} runs ${versionText(version)}, older than this PC links with – it links only for its update. Update Autark on ${pc} (on that PC: Settings › About).`;
}

/** A call to a linked PC below the floor that is not one of the update-only methods. */
export function outdatedError(deviceId: string, name: string, version: string | undefined): WorkforceError {
  return new WorkforceError('unavailable', outdatedText(name, version), { details: { deviceId, reachable: false, outdated: version ?? true } });
}

/** What a PC below the floor hears for any call but the update-only ones: who refuses, and to update itself. */
export function tooOldHere(selfName: string, selfVersion: string | undefined): WorkforceError {
  const me = plainLabel(selfName) || 'The other PC';
  return new WorkforceError('unavailable', `${me}${selfVersion ? ` (Autark ${selfVersion})` : ''} links only with an Autark of its release or newer: update Autark on this PC (Settings › About) – until then this link carries only the update.`, { details: { reachable: false, outdated: true } });
}
