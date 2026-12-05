// identity-sync P2 (30.11.2026): the version floor – one check at the hello instead of compatibility branches spread
// through sync, files, tools and the interface ("no extra logic for people on an old version – then they simply update").
// Hello and welcome carry the link protocol (handshake.ts LINK_PROTOCOL; none sent = 1). A linked PC below LINK_FLOOR
// still completes the handshake – it cannot do otherwise – but its link is an update-only link (mesh.ts): it does not
// count as online (no sync, no tools, no takeover through it), only the methods registered with `floor` pass in either
// direction – ping, device.caps (so its own updater sees this PC's newer version and checks at once), device.addresses,
// device.bye and system.update (Settings › Devices › Update still works for it) – and every other call either way is
// refused with the text below. Settings › Devices, devices.list and STATUS.md name the PC and its version
// (Device.outdated). Raised with the change that drops what an older PC needs; phone apps send `p` from this release on
// and are not held to the floor yet (their own updater runs on the store's pace).
// Owns: the floor number, the test and the words. Never: closes a link, or decides which methods pass (mesh.register).

import { WorkforceError } from '../../shared/errors.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import type { PeerVersion } from '../../shared/link/index.ts';

/** A linked PC below this protocol links only for its update. 2: the identity-sync rebuild (the release after 0.3.23). */
export const LINK_FLOOR = 2;

/**
 * A2A activation gate (Felix #441, 05.12.2026): the floor a PC raises for good once it holds a foreign agent's request, or
 * is about to (runtime/a2a/floor.ts). A PC that names a lower protocol – an older Autark, which would run such a request as
 * ordinary work, or one that names none – then links only for its update: no unit of the sync, no tool, no takeover, in
 * either direction. 4: the release with A2A (shared/api/protocol.ts LINK_PROTOCOL).
 */
export const A2A_FLOOR = 4;

/**
 * The raised floor, told along every link (A2A activation gate): this PC's floor rose, so the other one raises its own
 * before anything this PC sends after it – the link's frames arrive in the order they were sent (shared/link/channel.ts).
 * Never registered with `floor`: a PC below never hears it and never sends it.
 */
export const FLOOR_METHOD = 'device.floor';
/** Where this PC keeps its raised floor (kv, per PC, never lowered). */
export const FLOOR_KV = { ns: 'devices', key: 'floor' } as const;

/** True when the other side of a link is below the floor (`floor`: this PC's floor now, LINK_FLOOR unless raised). */
export const belowFloor = (peer: PeerVersion | undefined, floor: number = LINK_FLOOR): boolean => (peer?.p ?? 1) < floor;

const versionText = (version: string | undefined) => (version ? `Autark ${version}` : 'an older Autark');

/** This PC's words for a linked PC below the floor (Settings › Devices, devices.list, STATUS.md, a refused call). */
export function outdatedText(name: string, version: string | undefined): string {
  const pc = plainLabel(name) || 'That PC';
  return `${pc} runs ${versionText(version)}, older than this PC links with – it links only for its update. Update Autark on ${pc} (Settings › Devices › Update, or on that PC).`;
}

/** A call to a linked PC below the floor that is not one of the update-only methods. */
export function outdatedError(deviceId: string, name: string, version: string | undefined): WorkforceError {
  return new WorkforceError('unavailable', outdatedText(name, version), { details: { deviceId, reachable: false, outdated: version ?? true } });
}

/** What a PC below the floor hears for any call but the update-only ones: who refuses, and to update itself. */
export function tooOldHere(selfName: string, selfVersion: string | undefined): WorkforceError {
  const me = plainLabel(selfName) || 'The other PC';
  return new WorkforceError('unavailable', `${me}${selfVersion ? ` (Autark ${selfVersion})` : ''} links only with an Autark of its release or newer: update Autark on this PC (Settings › About) – until then this link carries only the update.`, { details: { reachable: false } });
}

/** A call to a linked PC whose confirmation of the raised floor is still missing (A2A gate, Felix #444): the link carries only the update. */
export function unconfirmedError(deviceId: string, name: string): WorkforceError {
  const pc = plainLabel(name) || 'That PC';
  return new WorkforceError('unavailable', `${pc} has not confirmed this PC's raised version floor (stored on that PC) – this link carries only the update until it does.`, { details: { deviceId, reachable: false } });
}

/** What a PC that has not confirmed the raised floor hears for any call but the update-only ones. */
export function notConfirmedHere(selfName: string): WorkforceError {
  const me = plainLabel(selfName) || 'The other PC';
  return new WorkforceError('unavailable', `${me} holds this link for its update only until the raised version floor is confirmed on this link.`, { details: { reachable: false } });
}