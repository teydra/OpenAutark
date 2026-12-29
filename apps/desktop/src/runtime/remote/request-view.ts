// A request through the server or the old home-network exchange as a row on the screens (requests.ts, split off 29.12.2026 to
// stay under the size limit): who would join, and what the row says.
// Owns: that reading of a request. Never: changes one.

import type { RemoteIncoming } from '../../shared/model/remote.ts';
import { maskedDigits, plainLabel } from '../../shared/text/device-label.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { peopleCalled } from './request-people.ts';
import type { PairRequest, TargetDeps } from './request-types.ts';
import { CODE_TRIES } from './typed-code.ts';

type Deps = Pick<TargetDeps, 'people' | 'person' | 'listedUser'>;

/** Whose device Accept makes it – for decide and for every screen that shows the request; undefined: a new person. */
export function userOf(deps: Deps, request: PairRequest): number | undefined {
  if (request.meaning.kind === 'personal') return request.meaning.user;
  return request.proposedName ? peopleCalled(deps, request.proposedName)[0]?.n : deps.listedUser(request.info.pub);
}

/** Who joins, as the row shows it; an Accept sends it back (Naming.as). */
export const shownAs = (deps: Deps, request: PairRequest): string => `${userOf(deps, request) ?? 'new'}:${request.proposedName ?? ''}`;

export function viewOf(deps: Deps, request: PairRequest): RemoteIncoming {
  const user = userOf(deps, request);
  return {
    id: request.id, kind: request.meaning.kind, deviceKind: request.info.kind, deviceId: request.info.id, name: request.label,
    fingerprint: fingerprintOf(fromB64url(request.info.pub)), types: true, ...(request.digits ? { digits: request.digits } : {}), ...(request.wrong ? { left: CODE_TRIES - request.wrong } : {}), ...(request.address ? { address: request.address } : {}),
    ...(request.account ? { account: true } : {}),
    expiresAt: request.expiresAt, ...(request.proposedName ? { proposedName: maskedDigits(request.proposedName) } : {}), as: shownAs(deps, request),
    ...(user !== undefined ? { user: { n: user, name: plainLabel(deps.person(user), 80) || `Person ${user}` } } : {}),
  };
}
