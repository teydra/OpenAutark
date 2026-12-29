// The words while a device joins by four digits, a QR code or a join code without the meeting server (design 2.6): on the new
// device its digits, and below them what an older version there asks for or shows; on a device of the company the request that
// says nothing of itself before its digits were typed. The words of the older way stand in connect-text.ts.
// Owns: these pure formatters (test/unit/devices/join-text.test.ts). Never: RPC, rendering, or a name nothing proved.

import type { RemoteIncoming, RemoteOutgoing } from '../../shared/model/remote.ts';
import type { JoinLine } from './connect-text.ts';

/** Where a request stands on a device of the company. */
export const WHERE_ACCEPT = 'Settings › Devices';
/** Where a company's number and QR code stand. */
export const WHERE_CODE = 'Settings › Team, Add a person';

/** Below the digits: a company device whose version is so old that it shows a code of its own and takes none. */
export const OLD_SHOWS = 'Does the other device show a code instead?';
export const OLD_SHOWS_HINT = 'An older version does. Type its 4 digits here.';

/** What stands on the new device while it waits; undefined: the older way's words fit (connect-text.ts joinLine). */
export function joinWaits(out: RemoteOutgoing): JoinLine | undefined {
  if (out.kind !== 'company' || out.invite) return undefined;
  if (out.right) {
    const there = out.name?.trim() || 'a device of the company';
    return { title: out.qr ? 'The QR code fits' : 'The digits are right', hint: `Now press Accept on ${there}: ${WHERE_ACCEPT}`, act: 'cancel' };
  }
  if (!out.types || out.name || out.code.length !== 4) return undefined;
  return {
    title: 'Type these digits on a device of the company', hint: `There, open ${WHERE_ACCEPT}: “Somebody wants to join”`, code: out.code,
    ...(out.older ? { older: out.older } : {}), ...(out.check ? { check: true as const } : {}), act: 'cancel',
  };
}

/** The line for an older version there, which asks for eight digits: "Older version? It asks for eight digits: 8127 4536". */
export const olderAsks = (older: string): string => `Older version? It asks for eight digits: ${older.replace(/(\d{4})(?=\d)/, '$1 ')}`;

/** A device that asks and has not been given its digits yet: its kind is all it may say. */
export const SOMEBODY = 'Somebody wants to join';
export const digitsHint = (request: Pick<RemoteIncoming, 'deviceKind' | 'left' | 'via'>): string => {
  if (request.left) return `These are not the digits it shows. ${request.left === 1 ? 'One try' : `${request.left} tries`} left.`;
  return [`Type the four digits the new ${request.deviceKind === 'phone' ? 'phone' : 'device'} shows`, request.via ? `waits on ${request.via.name}` : ''].filter(Boolean).join(' · ');
};
export const CROWDED = `More devices are asking than fit here. Is yours missing? Use the QR code instead: ${WHERE_CODE}.`;
/** Its digits were right, and it did not say who joins: the person who accepts names them. */
export const WHO_JOINS = 'It did not say who joins. Type the name here, then accept.';
