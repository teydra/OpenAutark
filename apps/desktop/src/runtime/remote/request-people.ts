// Whom a joining device's name means on the accepting side (requests.ts, split off 24.12.2026 to stay under the size limit).
// Owns: the people with a name, and why a device cannot join under one. Never: keeps a request or decides one.

import { plainLabel } from '../../shared/text/device-label.ts';
import type { TargetDeps } from './request-types.ts';

type People = Pick<TargetDeps, 'people' | 'person' | 'listedUser'>;

export function peopleCalled(deps: People, name: string): Array<{ n: number; name: string }> {
  const same = (value: string) => plainLabel(value, 80).toLowerCase(); // as the joining side saw it
  const wanted = same(name);
  return deps.people().filter((person) => same(person.name) === wanted);
}

/**
 * Why the device with this key cannot join under this name, else undefined: it is someone else's device here already, a new
 * account with a name that is taken, or a name two people share.
 */
export function clashOf(deps: People, pub: string, name: string | undefined, newAccount?: boolean): string | undefined {
  const listed = name ? deps.listedUser(pub) : undefined;
  if (listed !== undefined) {
    const called = peopleCalled(deps, name!);
    if (!newAccount && called.length === 1 && called[0].n === listed) return undefined;
    const owner = plainLabel(deps.person(listed), 80);
    return peopleCalled(deps, owner).length === 1 ? `This device already belongs to ${owner} here. Join as ${owner}.` : 'This device already belongs to someone here. Join with My ID instead.';
  }
  const same = name ? peopleCalled(deps, name).length : 0;
  if (newAccount && same) return `Someone called ${name} is already in this company. Use another name – or My ID, if that is you.`;
  return same > 1 ? `More than one person here is called ${name}. Join with My ID instead.` : undefined;
}
