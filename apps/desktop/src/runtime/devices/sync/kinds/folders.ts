// The synced folders as two kinds of the sync, between one person's own PCs: 'folders' – a member of a folder
// ("<folder>/<member>") and how its device sees it ("<folder>/<member>/state"), 'folder_files' – what a member holds at a
// path ("<folder>/<member>/<path>"). Every row has one writer, the device that runs its member: what comes back of it from
// elsewhere never replaces it. The files' contents travel as pieces (serveFolders), only where they are missing.
// Owns: these kinds, what of them is taken, and who may ask a folder's peer method. Never: decides about a file
// (folders/core.ts), or touches one (folders/engine.ts).

import type { RuntimeServices } from '../../../contracts.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import { SHA256 } from '../../basics.ts';
import { foldersOf, type FolderOptions } from '../../folders/service.ts';
import { travels } from '../../folders/source.ts';
import { FILES, MEMBERS, type Member, type MemberState } from '../../folders/store.ts';
import type { Row, Vv } from '../../folders/core.ts';
import { isOwnPc } from '../home.ts';
import type { DeviceSync } from '../pull.ts';
import { Refused, type Kind, type State } from './kind.ts';

export const FOLDER_METHOD = 'sync.folder';

const MEMBER = /^([0-9a-f]{16})\/([0-9a-f]{16})(\/state)?$/;
const FILE = /^([0-9a-f]{16})\/([0-9a-f]{16})\/(.{1,1000})$/s;
const MAX_MARKS = 1000;

function parts(pattern: RegExp, key: string): [string, string, string] {
  const match = pattern.exec(key);
  if (!match) throw new Refused(`no key of a synced folder: ${key.slice(0, 80)}`);
  return [match[1], match[2], match[3] ?? ''];
}
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;
const whole = (value: unknown, min = 0): value is number => Number.isSafeInteger(value) && (value as number) >= min;

function memberOf(state: State): Member {
  const { name, device, path, through } = state;
  if (!text(name, 200) || !text(device, 200) || !text(path, 1000) || (through !== undefined && !text(through, 200))) throw new Refused('no member of a synced folder');
  return { name, device, path, ...(through ? { through } : {}) };
}

function stateOf(state: State): MemberState {
  const { hold, away, reading, problems, stuck, marks } = state;
  const held = stuck as MemberState['stuck'] | undefined;
  if (!whole(problems) || (hold !== undefined && !text(hold, 1000)) || (reading !== undefined && !whole(reading)) || (held !== undefined && !(whole(held?.files) && text(held?.why, 1000)))
    || (marks !== undefined && !(Array.isArray(marks) && marks.length < 9 && marks.every((mark) => text(mark, 200))))) throw new Refused('no state of a synced folder');
  return { ...(hold ? { hold } : {}), ...(away === true ? { away } : {}), ...(reading ? { reading } : {}), problems, ...(held ? { stuck: { files: held.files, why: held.why } } : {}), ...(marks ? { marks: marks as string[] } : {}) };
}

/** A path arrives from another system: nothing in it may lead elsewhere or name what never travels. */
function carried(rel: string): void {
  if (!travels(rel)) throw new Refused('no path a synced folder carries');
}

function rowOf(state: State): Row {
  const { sha, size, at, vv } = state;
  const marks = vv && typeof vv === 'object' && !Array.isArray(vv) ? Object.entries(vv) : [];
  if (!(sha === '' || (typeof sha === 'string' && SHA256.test(sha))) || !whole(size) || !whole(at, -8.64e15) || at > 8.64e15
    || !marks.length || marks.length > MAX_MARKS || !marks.every(([name, count]) => name.length <= 100 && whole(count, 1))) throw new Refused('no row of a synced folder');
  return { sha, size, at, vv: Object.fromEntries(marks) as Vv };
}

export function folderKinds(s: RuntimeServices, options?: FolderOptions): Kind[] {
  const folders = foldersOf(s, options);
  const { store } = folders;
  return [{
    name: MEMBERS,
    read: (key) => { const [folder, member, state] = parts(MEMBER, key); return (state ? store.state(folder, member) : store.member(folder, member)) as State | undefined; },
    has: (key) => { const [folder, member, state] = parts(MEMBER, key); return Boolean(state ? store.state(folder, member) : store.member(folder, member)); },
    keys: () => store.memberKeys(),
    skips: (key) => { const [folder, member, state] = parts(MEMBER, key); return Boolean(state) && store.left(folder, member); },
    write: (key, state) => {
      const [folder, member, own] = parts(MEMBER, key);
      if (own) {
        if (folders.runs(folder, member)) return 'kept';
        store.setState(folder, member, stateOf(state));
        if (state.away === true) void folders.reconcile(); // its phone may be at this PC
        return undefined;
      }
      store.setMember(folder, member, memberOf(state));
      void folders.reconcile();
      return undefined;
    },
    drop: (key) => {
      const [folder, member, state] = parts(MEMBER, key);
      if (state) return;
      store.dropMember(folder, member);
      void folders.reconcile();
    },
    emit: () => {},
    listen: (changed) => folders.listen(changed),
  }, {
    name: FILES,
    read: (key) => store.sent(...parts(FILE, key)) as State | undefined,
    has: (key) => Boolean(store.row(...parts(FILE, key))),
    keys: () => store.rowKeys(),
    missingPages: () => store.missingPages(),
    skips: (key) => { const [folder, member] = parts(FILE, key); return store.left(folder, member); },
    write: (key, state) => {
      const [folder, member, rel] = parts(FILE, key);
      if (folders.runs(folder, member)) return 'kept';
      carried(rel);
      store.setRow(folder, member, rel, rowOf(state), text(state.seen, 200) ? state.seen : '');
      folders.poke(folder);
      return undefined;
    },
    drop: (key) => {
      const [folder, member, rel] = parts(FILE, key);
      if (folders.runs(folder, member)) { queueMicrotask(() => { if (store.row(folder, member, rel)) store.changed(FILES, key); }); return; } // mine, and it is still so: said once more
      store.dropRow(folder, member, rel);
      folders.poke(folder);
    },
    emit: () => {},
  }];
}

/** 'sync.folder': another PC of the same person checks or makes a place here, takes a piece, decides here, or wants the records once more. */
export async function serveFolders(core: DeviceSync, params: unknown, from: string): Promise<unknown> {
  if (!ownPc(core, from)) throw new WorkforceError('forbidden', 'Synced folders are between one person\'s own PCs.');
  const ask = (params ?? {}) as Record<string, unknown>;
  if (ask.op !== 'again') return foldersOf(core.s).serve(ask, from);
  core.feed.bump([MEMBERS, FILES]);
  core.poke();
  return { ok: true };
}

const ownPc = (core: DeviceSync, id: string): boolean => isOwnPc(core.s.db, id) && core.peer(id) !== undefined && core.peer(id)!.user.n === core.self()?.user.n;

/**
 * After a pull from `peer`: a transfer from there that broke off goes on. And an app version without these kinds passes
 * their lines over, so a PC that has them asks each own PC once for all of them. One whose app does not know the question has
 * none, and is asked again after its update.
 */
export async function pulledFolders(core: DeviceSync, peer: string): Promise<void> {
  if (!ownPc(core, peer)) return;
  foldersOf(core.s).resume(peer);
  await foldersOf(core.s).once(peer, () => core.s.devices.call(peer, FOLDER_METHOD, { op: 'again' }, undefined, 30_000));
}
