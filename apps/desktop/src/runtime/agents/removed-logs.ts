// 24.12.2026: a removed company leaves its Claude Code session logs behind. They lie in the logins all companies of this PC share
// (<home>/projects/<the path the turn ran in>), its own marks of them went with its database, and session-sweep.ts takes only
// what it has a mark of. Two weeks after the company went to the recycle bin its folders go; until then it can come back whole.
// The name of such a folder is no proof: Claude Code turns every character but a letter or digit into "-", and a removed
// company's number is given again. So one goes only when all of this holds, and stays at the first doubt:
// - this PC's own record says that company went to the bin (BINNED_FILE), at least WAIT_MS ago. A folder that is only missing
//   may have moved, or its drive is away. A company put back leaves that record (main/company-remove.ts).
// - nothing beside the companies could be it or the next one of its number, and no folder on this PC gives the same name.
// - its transcripts say they ran inside that company's folder: at least one does, and none names another place.
// - nothing in it was written after the company went (that would be the next one of its number), nor in the last WAIT_MS.
// Codex sorts its logs by day, not by folder: what a removed company left there stays.
// Owns: these rules. Never: a login found on this PC (the caller names the accounts), a folder of a company that is here.

import { promises as fsp, readdirSync, readFileSync, realpathSync } from 'node:fs';
import * as path from 'node:path';
import type { Clock } from '../contracts.ts';
import { projectFolder } from '../engines/claude/stale.ts';
import { BINNED_FILE, isCompanyId, parseBinned } from '../../shared/model/companies.ts';
import type { Account } from '../../shared/model/providers.ts';
import { isAside, newestIn, removeTree, takeAside } from '../system/remove-tree.ts';

export const WAIT_MS = 14 * 24 * 60 * 60 * 1000;
/** Every transcript of a turn names its folder in the first lines. */
const HEAD_BYTES = 64 * 1024;
/** Claude Code cuts a longer folder name and adds a hash: what it stands for cannot be told. */
const NAME_MAX = 200;

const lossy = (value: string): string => projectFolder(value).toLowerCase();

export interface RemovedLogsDeps {
  clock: Clock;
  /** Where this PC's companies lie; undefined: a start that has none (a test profile, a phone's own). */
  companies(): { dir: string } | undefined;
  /** This company's accounts whose login folder is the app's own and nobody else's. */
  accounts(): readonly Account[];
}

export function removedLogs(d: RemovedLogsDeps) {
  const proven = new Set<string>(); // transcripts that named their company: a look that ran out of time goes on after them
  const kept = new Set<string>(); // folders with another place's transcript in them: not read again before the next start
  return {
    name: 'session logs of removed companies',
    async run(until: number, going: () => boolean = () => true): Promise<number> {
      const on = (): boolean => going() && d.clock.now() < until;
      const dir = d.companies()?.dir;
      let gone = 0;
      if (dir === undefined) return gone;
      const homes = new Set(d.accounts().flatMap((account) => (account.provider === 'claude' && account.home ? [account.home] : [])));
      for (const home of homes) {
        const projects = path.join(home, 'projects');
        for (const name of await ownFolders(home, projects)) {
          if (!on()) return gone;
          const folder = path.join(projects, name);
          if (isAside(name)) { if (await removeTree(folder, on)) gone += 1; continue; }
          const company = removed(dir, d.clock.now()).find((one) => one.owns(name));
          if (!company || kept.has(folder)) continue;
          const newest = await newestIn(folder, (stat) => stat.mtimeMs, on);
          if (newest === undefined || newest >= company.at) continue;
          const whose = await transcripts(folder, company.folders, proven, on);
          if (whose === 'other') kept.add(folder);
          if (whose !== 'its own' || await livingFolder(name) || !on()) continue;
          // reading took a while: its number may have been given again meanwhile
          if (!removed(dir, d.clock.now()).some((one) => one.owns(name) && one.at === company.at)) continue;
          const aside = await takeAside(folder);
          if (aside && await removeTree(aside, on)) gone += 1;
        }
      }
      return gone;
    },
  };
}

interface Removed { at: number; folders: string[]; owns(name: string): boolean }

/** The companies that went to the bin long enough ago and that nothing beside the others could be. */
function removed(dir: string, now: number): Removed[] {
  let here: string[];
  let text: string;
  let real: string;
  try { here = readdirSync(dir).map(lossy); text = readFileSync(path.join(dir, BINNED_FILE), 'utf8'); real = realpathSync(dir); } catch { return []; }
  const went = new Map<string, number>();
  for (const entry of parseBinned(text)) if (isCompanyId(entry.folder)) went.set(entry.folder, Math.max(went.get(entry.folder) ?? 0, entry.gone ?? entry.at));
  return [...went].flatMap(([id, at]) => {
    if (at > now - WAIT_MS || here.some((name) => name === id || name.startsWith(`${id}-`))) return [];
    const folders = [...new Set([path.join(dir, id), path.join(real, id)])]; // the companies may lie behind a link
    const owns = (name: string): boolean => name.length < NAME_MAX && folders.map(lossy).some((own) => name.toLowerCase() === own || name.toLowerCase().startsWith(`${own}-`));
    return [{ at, folders, owns }];
  });
}

/** The project folders of a login; none when the login or its folder of them is a link: that leads to somebody's own. */
async function ownFolders(home: string, projects: string): Promise<string[]> {
  try {
    if (!(await fsp.lstat(home)).isDirectory() || !(await fsp.lstat(projects)).isDirectory()) return [];
    return (await fsp.readdir(projects, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch { return []; }
}

/** Whose turns the transcripts in `folder` come from. A transcript that names no folder says nothing. */
async function transcripts(folder: string, own: readonly string[], proven: Set<string>, on: () => boolean): Promise<'its own' | 'other' | 'unknown'> {
  let named = false;
  try {
    for (const name of await fsp.readdir(folder)) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(folder, name);
      if (!on() || !(await fsp.lstat(file)).isFile()) return 'unknown';
      if (proven.has(file)) { named = true; continue; }
      const cwd = await cwdIn(file);
      if (cwd === undefined) continue;
      if (!own.some((dir) => within(dir, cwd))) return 'other';
      proven.add(file);
      named = true;
    }
  } catch { return 'unknown'; }
  return named ? 'its own' : 'unknown';
}

async function cwdIn(file: string): Promise<string | undefined> {
  const handle = await fsp.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    const found = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buffer.toString('utf8', 0, bytesRead)); // in a text its quotes would be escaped
    return found ? JSON.parse(found[1]) as string : undefined;
  } finally { await handle.close(); }
}

function within(dir: string, cwd: string): boolean {
  const from = path.relative(dir, cwd);
  return !from.startsWith('..') && !path.isAbsolute(from);
}

/** Whether a folder on this PC, wherever it lies, gives this very name today. What cannot be looked into counts as one. */
async function livingFolder(name: string): Promise<boolean> {
  const drive = /^([a-z])--/i.exec(name);
  if (process.platform === 'win32' && !drive) return true; // a network place: not looked into
  const from = process.platform === 'win32' ? `${drive![1]}:\\` : '/';
  const search = async (dir: string, rest: string): Promise<boolean> => {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (error) { return !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? ''); }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const part = lossy(entry.name);
      if (rest === part || (rest.startsWith(`${part}-`) && await search(path.join(dir, entry.name), rest.slice(part.length + 1)))) return true;
    }
    return false;
  };
  return search(from, name.toLowerCase().slice(process.platform === 'win32' ? 3 : 1));
}
