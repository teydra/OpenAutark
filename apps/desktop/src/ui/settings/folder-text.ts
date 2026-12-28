// Owns: the words of "Synced folders" in Settings › Devices (SyncedFolders.tsx): how a folder and each device's copy stand, and
// what a conflict asks. Pure formatters (test/unit/devices/connect-text.test.ts). Never: RPC or rendering.

import type { FolderMember, FolderVersion, FolderView } from '../../shared/model/folders.ts';

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A state in a word or two, with the dot that goes with it (settings.css .dot). */
export interface FolderState { dot: 'online' | 'connecting' | 'pairing' | 'offline'; text: string }

/** How one device's copy stands. Only what is known is said: of a device that is away nobody knows what changed on it. */
export function memberState({ online, hold, reading, waiting, stuck }: FolderMember): FolderState {
  if (!online) return { dot: 'offline', text: 'Offline' };
  if (hold) return { dot: 'pairing', text: 'Paused' };
  if (reading !== undefined) return { dot: 'connecting', text: reading ? `Reading ${count(reading, 'file', 'files')}` : 'Getting ready' };
  if (waiting && stuck && stuck.files >= waiting) return { dot: 'pairing', text: count(waiting, 'file waits', 'files wait') };
  return waiting ? { dot: 'connecting', text: `${count(waiting, 'file', 'files')} to come` } : { dot: 'online', text: 'Up to date' };
}

/** What a device's row says under its path: why it is paused, why something does not come (unless a file's own row says it: `named`), what cannot travel from it. */
export function memberNote({ online, hold, waiting, stuck, problems }: FolderMember, named: FolderView['problems'] = []): string {
  return [
    online && hold ? hold : '',
    online && !hold && stuck && !named.some(({ why }) => why === stuck.why) ? stuck.why : '',
    (!online || hold) && waiting ? `${count(waiting, 'file', 'files')} still to come.` : '',
    problems ? `${count(problems, 'file cannot', 'files cannot')} be synced from here.` : '',
  ].filter(Boolean).join(' ');
}

/** The folder as a whole, the thing that needs the person first; "Up to date" only when every device is there and has everything. */
export function folderState({ members, conflictCount }: FolderView): FolderState {
  const names = (some: readonly FolderMember[]) => some.map(({ name }) => name).join(', ');
  const away = members.filter(({ online }) => !online);
  const paused = members.filter(({ online, hold }) => online && hold);
  const busy = members.some((one) => memberState(one).dot === 'connecting');
  const stuck = Math.max(0, ...members.filter(({ online, hold }) => online && !hold).map(({ waiting }) => waiting));
  if (conflictCount) return { dot: 'pairing', text: `${count(conflictCount, 'file', 'files')} to decide` };
  if (paused.length) return { dot: 'pairing', text: `Paused on ${names(paused)}` };
  if (busy) return { dot: 'connecting', text: 'Syncing' };
  if (stuck) return { dot: 'pairing', text: count(stuck, 'file waits', 'files wait') };
  if (away.length) return { dot: 'offline', text: `${names(away)} offline, catches up later` };
  return { dot: 'online', text: members.length === 2 ? 'Up to date on both devices' : `Up to date on all ${members.length} devices` };
}

/** The line under a folder's name: its state and how many files it holds. */
export const folderHint = (view: FolderView): string =>
  `${folderState(view).text} · ${count(Math.max(0, ...view.members.map(({ files }) => files)), 'file', 'files')}`;

/** What a conflict asks, and its versions: where each is, how big, from when. */
export function versionsHint(versions: readonly FolderVersion[], when: (ms: number) => string, size: (bytes: number) => string): string {
  return `${versions.length === 2 ? 'Two' : versions.length} versions, which one stays? · ${versions.map(({ devices, size: bytes, at, deleted }) => `${devices.join(', ')}: ${deleted ? 'deleted' : size(bytes)}, ${when(at)}`).join(' · ')}`;
}

/** The choices of a conflict: each version, and both (all) when more than one still has a file. */
export function keepWords(versions: readonly FolderVersion[]): Array<{ keep: string; label: string }> {
  const living = versions.filter(({ deleted }) => !deleted).length;
  return [
    ...versions.map(({ keep, devices, deleted }) => ({ keep, label: deleted ? 'Delete it' : `Keep ${devices.join(', ')}` })),
    ...(living > 1 ? [{ keep: 'both', label: living > 2 ? 'Keep all' : 'Keep both' }] : []),
  ];
}

export const moreConflicts = (n: number): string => `${n} more to decide after these`;
