// The conflict rules of the file roots (rebuild identity-sync P7, 30.11.2026; the table in roots.ts): what happens when two
// devices hold a file differently, one pure rule each.
// - newer (data): the unit's version order of the version-vector sync (sync/kinds/files.ts): the newer change wins, at the
//   first sync the older device's; a file saved here later than an arriving change stays.
// - content (blobs): a file's name is its sha256, so two holders never differ – a pull is checked against it (engine.ts).
// - both (home:<agent>, sync/kinds/home.ts; 02.12.2026 on the units): every file carries its own small version vector – how
//   many changes each device made to it (`vv`, by device number). A version whose vector holds everything the other's does
//   and more saw it: it comes (or stays, and goes back). Neither saw the other – both changed it offline: the arriving one
//   takes the name and the one here stays beside it as "name (from <device>).ext" (copyName); a removal never beats a
//   change made without seeing it. This replaced the per-PC "agreed" list of the old mirror: an offline home that missed
//   several changes takes the last one without a copy, because its vector holds the ones before.
// - cookies (browser:<agent>): cookies.ts putIn – three states, no clock.
// - token (logins:<plan>): a login replaces the one here only when it is newer by the login's own time – never an equal
//   or older one – and never one of another account when both say whose they are (newerToken: sync/kinds/logins.ts between
//   devices, accounts/login-file.ts takeLogin from a CLI's default home).
// - never (send:<id>): an arriving file takes a free name, nothing is replaced (writer.ts placeFile, placeFolder).
// Owns: these decisions. Never: reads, writes or sends a file.

import path from 'node:path';

/** A file's own version vector: device number → how many changes that device made to it. */
export type Vv = Record<string, number>;
/** A version of a file as the 'both' rule compares it: sha '' = removed. */
export interface Version { sha: string; vv: Vv }

/** Whether `a` saw every change `b` holds and at least one more. */
export function dominates(a: Vv, b: Vv): boolean {
  let more = false;
  for (const [device, n] of Object.entries(b)) if ((a[device] ?? 0) < n) return false;
  for (const [device, n] of Object.entries(a)) if (n > (b[device] ?? 0)) more = true;
  return more;
}

/** Both vectors as one (the larger count per device). */
export function joinVv(a: Vv, b: Vv): Vv {
  const out: Vv = { ...a };
  for (const [device, n] of Object.entries(b)) if (n > (out[device] ?? 0)) out[device] = n;
  return out;
}

/** `vv` with one more change of `device`. */
export const bumpVv = (vv: Vv, device: number): Vv => ({ ...vv, [String(device)]: (vv[String(device)] ?? 0) + 1 });

/**
 * Rule 'both': what this device does with the arriving version `theirs` while it holds `mine` – 'same': the same content
 * (the vectors join); 'take': theirs saw mine, it comes; 'keep': mine saw theirs, or mine is a change and theirs a removal
 * made without seeing it – mine stays and goes back; 'aside': both changed it without seeing the other – mine stays beside
 * it under copyName, theirs takes the name.
 */
export function decide(mine: Version, theirs: Version): 'same' | 'take' | 'keep' | 'aside' {
  if (mine.sha === theirs.sha) return 'same';
  if (dominates(theirs.vv, mine.vv)) return 'take';
  if (dominates(mine.vv, theirs.vv)) return 'keep';
  if (!theirs.sha) return 'keep'; // removed there, changed here: the change stays
  if (!mine.sha) return 'take'; // removed here, changed there: the change comes
  return 'aside';
}

/** "notes.md" → "notes (from Tower).md": the name of the version `device` wrote that met another one. */
export function copyName(rel: string, device: string): string {
  const at = rel.lastIndexOf('/');
  const { name, ext } = path.posix.parse(rel.slice(at + 1));
  const from = device.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/[. ]+$/, '').trim() || 'another device';
  return `${rel.slice(0, at + 1)}${name} (from ${from})${ext}`;
}

/** A plan login as the 'token' rule compares it: its own time (0: emptied) and whose it is, where the caller counts that. */
export interface Token { at: number; who?: string }

/** Rule 'token': 'take' when `theirs` replaces the login `here`; 'older' – here is as new or newer; 'other' – another account's. */
export function newerToken(here: Token | undefined, theirs: Token): 'take' | 'older' | 'other' {
  if (here && here.at >= theirs.at) return 'older';
  return here?.who && theirs.who && here.who !== theirs.who ? 'other' : 'take';
}
