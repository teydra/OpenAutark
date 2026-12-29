// A grant that fits into the last word of a pairing without the server (29.12.2026): that word is one message, so it is shorter
// than an answer that comes in pieces. What a new device cannot start without always stays: the company's key and name, its
// certificate, its own row and person, and every device, so that it finds one. The rest comes over its first link.
// Owns: what is left out, in which order. Never: what a grant is (accept.ts), its seal.

import { sealedLength, type Removal, type RowDevice, type RowUser } from '../../shared/company/index.ts';

/** The longest sealed grant such a word takes, with room for the names beside it. */
export const TYPED_ROOM = 86_000;

type Lists = { me: { user: number }; users: RowUser[]; devices: Array<RowDevice & { addresses?: string[] }>; removed: Removal[] };

export function fitGrant(grant: Record<string, unknown>, room = TYPED_ROOM): Record<string, unknown> {
  const fits = (value: Record<string, unknown>) => sealedLength(value) <= room;
  if (fits(grant)) return grant;
  const { me, users, devices } = grant as unknown as Lists;
  const owners = new Set([me.user, ...devices.map((device) => device.user)]);
  const short = { ...grant, users: users.filter(({ n }) => owners.has(n)), removed: [] };
  if (fits(short)) return short;
  return { ...short, users: users.filter(({ n }) => n === me.user) };
}
