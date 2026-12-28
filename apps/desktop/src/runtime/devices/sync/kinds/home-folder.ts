// Where and whether an agent's home project is mirrored on this device (kinds/home.ts; Umzug 21.11.2026, part 2, on the
// units 02.12.2026). An agent's home project (agent.json `home`, agent-core/home.ts) is the same folder on every device it
// is at home on – whole files at the same absolute path. This device mirrors it while it is one of the agent's homes with
// another home linked (files/roots.ts homePeers – an agent at home on one device shares nothing), the path is one of this
// system's own disks, no part of the app's data and no whole disk, changing files in it is open to the agent under this
// device's security rules, and the folder is there (or the one above it – then it is made). Else it is 'held': what
// arrives waits and is put on the disk when the folder can be mirrored again, and the device says why – its word, the unit
// `home:<agent>@<n>`, which the agent reads once on the device it runs on (a new reason once more).
// The folder has an identity (files/scan.ts rootId). A folder that is gone after it was mirrored never reads as its files
// removed: it is 'held' until a folder is there again, which starts 'fresh' – as does a folder replaced by another one under
// the same path, a new home and another home project path (what was kept for the path before goes): what such a folder
// holds is compared with the units before anything travels (home-take.ts reconcile). Gone is forgotten: a folder in its
// place starts fresh even with the same inode (ext4 gives one just freed).
// Owns: that decision, the folder records (kv 'sync.home.folder'), the words and the one line to the agent.
// Never: reads or writes a file of the project (home.ts, home-take.ts do).

import { mkdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../../../contracts.ts';
import type { Numbers } from '../../../numbers/types.ts';
import { MAIN_THREAD } from '../../../../shared/model/origin.ts';
import { plainLabel } from '../../../../shared/text/device-label.ts';
import { saveRepairNotes } from '../../../agents/turn-finish.ts';
import { KvRepo } from '../../../store/kv.ts';
import { localAbsolute } from '../../landing.ts';
import { homePeers, rootId } from '../../files/index.ts';
import { homeElsewhere } from '../home.ts';
import { fold } from '../../basics.ts';

const FOLDER_NS = 'sync.home.folder';
const WORD_NS = 'sync.home.word';
const TOLD_NS = 'sync.home.told';

/**
 * off – no home of the agent here with another home linked, or no home project named: nothing is mirrored; held – the folder
 * cannot be mirrored here now (`why`): what arrives waits; fresh – mirrored from now on, what the folder holds is compared
 * with the units first; on – mirrored.
 */
export type Mode = 'off' | 'held' | 'fresh' | 'on';

/** An agent's home project here: the path agent.json names, where it lies on this disk, the folder's key (one per folder) and identity. */
export interface Folder { agentId: string; mode: Mode; home: string; root: string; key: string; id: string; why: string }

/** What this device keeps of an agent's folder: the path and folder it mirrors, a fresh start owed, why it went. */
interface Kept { home: string; id: string; fresh?: true; lost?: string }

const within = (root: string, target: string): boolean => { const rel = path.relative(fold(root), fold(target)); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
const isDir = (target: string): boolean => { try { return statSync(target).isDirectory(); } catch { return false; } };

export class Folders {
  private readonly s: RuntimeServices;
  private readonly numbers: Numbers;
  private readonly kv: KvRepo;
  /** Where a home project lies on this device's disk (tests give each device its own). */
  readonly place: (home: string) => string;
  /** Called when an agent's home project is another path now: what was kept for the one before goes. */
  moved: (agentId: string) => void = () => {};
  /** This device's word about a folder changed (the unit `home:<agent>@<n>`). */
  said: (key: string) => void = () => {};

  constructor(s: RuntimeServices, numbers: Numbers, place: (home: string) => string = (home) => home) {
    this.s = s;
    this.numbers = numbers;
    this.kv = new KvRepo(s.db);
    this.place = place;
  }

  /** This device's number (0 before numbers gave one). */
  self(): number { return this.numbers.self()?.device ?? 0; }

  /** A device's name in a text: its name in the devices list, else "device n". */
  label(n: number): string { return plainLabel(this.numbers.device(n)?.name) || `device ${n}`; }

  /** The folder a home path names here – by the real path of the folder above it, so the key stays when the folder itself goes and two spellings are one folder. */
  key(home: string): string {
    const root = path.resolve(this.place(home));
    let above = path.dirname(root);
    try { above = realpathSync(above); } catch { /* not there: as written */ }
    return fold(path.join(above, path.basename(root)));
  }

  /** Why this device cannot mirror `home` for `agentId`, as far as the path and the rules tell (undefined: they allow it). */
  private problem(agentId: string, home: string, root: string): string | undefined {
    const me = this.label(this.self());
    if (!localAbsolute(home)) return `${home} is no folder path on ${me}`;
    const data = this.s.paths?.data;
    if (path.dirname(root) === root || (data && (within(data, root) || within(root, data)))) return `${home} is no project folder on ${me}`; // a whole disk, or the app's own data
    let verdict = 'open';
    try { if (this.s.security) verdict = this.s.security.check({ agentId, capability: 'write', path: home, fingerprint: '' }); } catch { verdict = 'ask'; }
    return verdict === 'open' ? undefined : `changing files in ${home} is closed to me on ${me}`;
  }

  /** The agent's home project here now (see the header); makes a folder whose folder above is there, and keeps what it found. */
  evaluate(agentId: string): Folder {
    const off: Folder = { agentId, mode: 'off', home: '', root: '', key: '', id: '', why: '' };
    let home: string | undefined;
    try { home = homePeers(this.s, agentId).length ? this.s.agentCore?.homes.stored(agentId) : undefined; } catch { home = undefined; }
    if (!home) return off;
    const root = this.place(home);
    const folder = { ...off, home, root, key: this.key(home) };
    let kept = this.kv.get<Kept>(FOLDER_NS, agentId);
    if (!kept || kept.home !== home) { // another home project path (or the first): it starts fresh, what was kept for the one before goes
      if (kept) this.moved(agentId);
      kept = { home, id: '', fresh: true };
    }
    const held = (why: string): Folder => { this.keep(agentId, kept!); this.word(agentId, why); return { ...folder, mode: 'held', why }; };
    const why = this.problem(agentId, home, root);
    if (why) return held(why);
    const me = this.label(this.self());
    let id = rootId(root);
    if (id === undefined) {
      if (kept.lost) return held(kept.lost); // it went while mirrored: it starts again when a folder is there
      if (kept.id) { // it went: nothing it held is told as removed, and what was known of that folder is forgotten
        kept = { home, id: '', lost: `${home} is no longer there on ${me}` };
        this.s.log.info('home project folder gone', { agentId });
        return held(kept.lost!);
      }
      let file = false;
      try { file = !statSync(root).isDirectory(); } catch { file = false; }
      if (file) return held(`${home} is a file on ${me}`);
      if (!isDir(path.dirname(root))) return held(`the folder above ${home} does not exist on ${me}`);
      try { mkdirSync(root); } catch (error) { return held(`${home} could not be made on ${me} (${(error as NodeJS.ErrnoException).code ?? 'error'})`); }
      id = rootId(root) ?? '';
      kept = { home, id, fresh: true };
    } else if (kept.lost) {
      kept = { home, id, fresh: true }; // a folder is there again: another one, whatever its inode
    } else if (kept.id && kept.id !== id) {
      this.tell(agentId, this.self(), `${home} was replaced by another folder on ${me}`); // it starts fresh: both sides keep and get everything
      this.s.log.info('home project folder replaced', { agentId });
      kept = { home, id, fresh: true };
    } else if (!kept.id) {
      kept = { ...kept, id };
    }
    this.keep(agentId, kept);
    this.word(agentId, '');
    return { ...folder, mode: kept.fresh ? 'fresh' : 'on', id: kept.id };
  }

  /** The agent's folder as kept, without looking or making anything (a piece served): mirrored only while it is the folder it was. */
  current(agentId: string): Folder | undefined {
    const kept = this.kv.get<Kept>(FOLDER_NS, agentId);
    let home: string | undefined;
    try { home = this.s.agentCore?.homes.stored(agentId); } catch { home = undefined; }
    if (!kept?.id || kept.lost || !home || kept.home !== home) return undefined;
    const root = this.place(home);
    return rootId(root) === kept.id ? { agentId, mode: kept.fresh ? 'fresh' : 'on', home, root, key: this.key(home), id: kept.id, why: '' } : undefined;
  }

  /** Whether the folder is still the one it was when `folder` was evaluated, and still this agent's: its id can move when two PCs' lists meet (a look or a take ends when not). */
  alive(folder: Folder): boolean {
    return Boolean(folder.id) && rootId(folder.root) === folder.id && this.kv.get<Kept>(FOLDER_NS, folder.agentId)?.id === folder.id;
  }

  /** The fresh start of `folder` is done: from now on it is mirrored. */
  settled(folder: Folder): void {
    const kept = this.kv.get<Kept>(FOLDER_NS, folder.agentId);
    if (kept?.home === folder.home && kept.id === folder.id && kept.fresh) this.keep(folder.agentId, { home: kept.home, id: kept.id });
  }

  private keep(agentId: string, kept: Kept): void {
    const before = this.kv.get<Kept>(FOLDER_NS, agentId);
    if (JSON.stringify(before) !== JSON.stringify(kept)) this.kv.set(FOLDER_NS, agentId, kept, this.s.clock.now());
  }

  // ---------------------------------------------------------------- words

  /** This device's word about the agent's folder ('' – it mirrors it); a changed one travels and the agent hears it here. */
  private word(agentId: string, why: string): void {
    const n = this.self();
    if (!n) return;
    const key = `${agentId}@${n}`;
    const before = this.kv.get<{ why: string }>(WORD_NS, key);
    if ((before?.why ?? '') === why) return;
    this.kv.set(WORD_NS, key, { why }, this.s.clock.now());
    this.tell(agentId, n, why);
    this.said(key);
  }

  /** The word kept for `key` ('<agent>@<n>'). */
  wordOf(key: string): { why: string } | undefined {
    return this.kv.get<{ why: string }>(WORD_NS, key);
  }

  /** The words of this device (their units, before they were stamped). */
  words(): string[] {
    const n = this.self();
    return this.kv.list<{ why: string }>(WORD_NS, '').filter(({ key }) => key.endsWith(`@${n}`)).map(({ key }) => key);
  }

  /** Device `n`'s word about the agent's folder arrived. */
  heard(agentId: string, n: number, why: string): void {
    this.kv.set(WORD_NS, `${agentId}@${n}`, { why }, this.s.clock.now());
    this.tell(agentId, n, why);
  }

  /** Device `n` said why it does not mirror the project (`why` '': it does): the agent reads it once, on the device it runs on. */
  private tell(agentId: string, n: number, why: string): void {
    try {
      if (homeElsewhere(this.s, agentId)) return;
      const key = `${agentId}@${n}`;
      const before = this.kv.get<string>(TOLD_NS, key);
      if (!why) { if (before !== undefined) this.kv.delete(TOLD_NS, key); return; }
      if (before === why) return;
      this.kv.set(TOLD_NS, key, why, this.s.clock.now());
      saveRepairNotes(this.s, agentId, MAIN_THREAD, [`My home project is not mirrored: ${why.slice(0, 400)}.`]);
    } catch (error) {
      this.s.log.warn('home project line not kept', { agentId, error: String((error as Error)?.message ?? error) });
    }
  }
}
