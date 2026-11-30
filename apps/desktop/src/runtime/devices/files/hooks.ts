// The conflict rules of the file roots (rebuild identity-sync P7, 30.11.2026; roots.ts `conflict`): what happens when two
// devices hold a file differently, one pure rule each.
// - newer (data): the newer `at` wins, then the larger hash; at the first link what only the joining device has gives
//   way (newerWins – sync/stamps.ts wins, the rule of every synced unit).
// - content (blobs): a file's name is its sha256, so two holders never differ – a pull is checked against it (engine.ts).
// - both (home:<agent>): three states – mine, theirs and the version both last agreed on (decide): only they changed it,
//   theirs comes; only I, mine goes; both, the later writer (newer: the file's own time, then the larger sha – both
//   devices name the same one) keeps the name and the other stays beside it as "name (from <device>).ext" (copyName).
// - cookies (browser:<agent>): cookies.ts putIn – three states, no clock.
// - token (logins:<plan>): a login replaces the one here only when it is newer by the login's own time – never an equal
//   or older one – and never one of another account when both say whose they are (newerToken: sync/kinds/logins.ts between
//   devices, accounts/login-file.ts takeLogin from a CLI's default home).
// - never (send:<id>): an arriving file takes a free name, nothing is replaced (writer.ts placeFile, placeFolder).
// Owns: these decisions. Never: reads, writes or sends a file.

import path from 'node:path';
import { wins } from '../sync/stamps.ts';

/** A version of a file as the 'both' rule compares it: sha '' = gone. */
export interface Version { sha: string; mtime: number }

/** Rule 'newer': whether `theirs` replaces `mine`; `joined`: this device joined the sender (at the first link it gives way). */
export function newerWins(theirs: { at: number; sha: string }, mine: { at: number; sha: string } | undefined, joined: boolean): boolean {
  return wins({ at: theirs.at, h: theirs.sha }, mine && { at: mine.at, h: mine.sha }, joined);
}

/**
 * Rule 'both': what this device does with a file the other holds as `theirs` while it holds `mine` and both last agreed
 * on `base`: 'same' – nothing; 'take' – theirs comes (only they changed it); 'give' – mine goes (only I changed it);
 * 'aside' – both changed it and theirs is the newer one: mine stays beside it under copyName, theirs comes.
 */
export function decide(mine: Version | undefined, base: string | undefined, theirs: Version): 'same' | 'take' | 'give' | 'aside' {
  const m = mine?.sha ?? '';
  const b = base ?? '';
  if (theirs.sha === m) return 'same';
  if (m === b) return 'take';
  if (theirs.sha === b || !theirs.sha) return 'give'; // gone there, changed here: the change stays
  if (!m) return 'take'; // gone here, changed there
  return newer(theirs, mine!) ? 'aside' : 'give';
}

/** Whether `a` is the later writer (the file's own time; the same time: the larger sha, so both devices say the same). */
export function newer(a: Version, b: Version): boolean {
  const [x, y] = [Math.floor(a.mtime), Math.floor(b.mtime)];
  return x !== y ? x > y : a.sha > b.sha;
}

/** "notes.md" → "notes (from Tower).md": the name of the version `device` wrote that lost against a newer one. */
export function copyName(rel: string, device: string): string {
  const at = rel.lastIndexOf('/');
  const { name, ext } = path.posix.parse(rel.slice(at + 1));
  const from = device.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/[. ]+$/, '').trim() || 'another PC';
  return `${rel.slice(0, at + 1)}${name} (from ${from})${ext}`;
}

/** A plan login as the 'token' rule compares it: its own time (0: emptied) and whose it is, where the caller counts that. */
export interface Token { at: number; who?: string }

/** Rule 'token': 'take' when `theirs` replaces the login `here`; 'older' – here is as new or newer; 'other' – another account's. */
export function newerToken(here: Token | undefined, theirs: Token): 'take' | 'older' | 'other' {
  if (here && here.at >= theirs.at) return 'older';
  return here?.who && theirs.who && here.who !== theirs.who ? 'other' : 'take';
}
