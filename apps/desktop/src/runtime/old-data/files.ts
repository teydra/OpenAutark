// The old data's plain files (old-data takeover, 07.12.2026): what means the same in this version is copied into the new
// data folder – memory notes outside agents/, branches/ and chats/ (those are keyed by ids the new company does not have),
// the shared skills of a workspace that lay inside the old folder, theme.css – each file only where none of that path
// exists yet, so nothing the person already has is overwritten and a repeat copies nothing twice. What stays behind is
// listed by its path in the old folder for the report.
// Owns: these copy rules and the list of what is left. Never: writes, moves or deletes anything in the old folder,
// follows a link out of it, or overwrites a file in the new one.

import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** Memory folders keyed by an old agent, space or chat id: listed, not copied. */
export const KEYED_MEMORY = ['agents', 'branches', 'chats'] as const;
/** Old folder entries the report names with what they are, when they exist. */
export const LEFT_ENTRIES: ReadonlyArray<{ entry: string; what: string }> = [
  { entry: 'prompts', what: 'your own versions of the AI texts (they would replace today\'s standard texts)' },
  { entry: 'modes', what: 'your own modes (tool names may have changed)' },
  { entry: 'security', what: 'your security texts and agreements with the AI' },
  { entry: 'connectors', what: 'connected apps and mailboxes (may hold tokens)' },
  { entry: 'pages', what: 'your own pages in the app' },
  { entry: 'accounts', what: 'model sign-ins (they do not work when copied: sign in again)' },
  { entry: 'blobs', what: 'stored files, pictures and recordings' },
  { entry: 'side-tabs.json', what: 'the tabs of your side pane' },
  { entry: 'browser-profiles', what: 'browser logins of the agents (sign in again)' },
];

export interface CopyCount { copied: number; skipped: number; failed: number }
const zero = (): CopyCount => ({ copied: 0, skipped: 0, failed: 0 });
const MAX_FILES = 20_000;

/** Regular files under `dir` (relative, posix), no links followed, at most MAX_FILES. */
export function filesUnder(dir: string, skip: (rel: string) => boolean = () => false): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    let names: string[];
    try { names = readdirSync(path.join(dir, rel)); } catch { return; }
    for (const name of names.sort()) {
      if (out.length >= MAX_FILES) return;
      const child = rel ? `${rel}/${name}` : name;
      if (skip(child)) continue;
      let stat;
      try { stat = lstatSync(path.join(dir, child)); } catch { continue; }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(child);
      else if (stat.isFile()) out.push(child);
    }
  };
  walk('');
  return out;
}

/** Copies each file of `rels` from `from` to `to` unless one of that path exists there. */
function copyEach(from: string, to: string, rels: readonly string[]): CopyCount {
  const count = zero();
  for (const rel of rels) {
    const target = path.join(to, ...rel.split('/'));
    if (existsSync(target)) { count.skipped++; continue; }
    try {
      mkdirSync(path.dirname(target), { recursive: true });
      copyFileSync(path.join(from, ...rel.split('/')), target);
      count.copied++;
    } catch {
      count.failed++;
    }
  }
  return count;
}

/** Memory notes that mean the same here (see the header). */
export function copyMemory(oldDir: string, dataDir: string): CopyCount & { keyed: Record<string, number> } {
  const from = path.join(oldDir, 'memory');
  const keyed: Record<string, number> = {};
  for (const folder of KEYED_MEMORY) {
    const n = filesUnder(path.join(from, folder)).length;
    if (n) keyed[folder] = n;
  }
  const rels = filesUnder(from, (rel) => (KEYED_MEMORY as readonly string[]).includes(rel));
  return { ...copyEach(from, path.join(dataDir, 'memory'), rels), keyed };
}

/** The shared skills of a workspace that lay inside the old folder (another company's; the first company's is outside). */
export function copySkills(oldDir: string, workspace: string): CopyCount & { names: string[] } {
  const from = path.join(oldDir, 'workspace', 'skills');
  const names: string[] = [];
  const count = zero();
  let entries: string[] = [];
  try { entries = readdirSync(from).sort(); } catch { return { ...count, names }; }
  for (const name of entries) {
    const dir = path.join(from, name);
    try { if (!lstatSync(dir).isDirectory() || !existsSync(path.join(dir, 'SKILL.md'))) continue; } catch { continue; }
    if (existsSync(path.join(workspace, 'skills', name))) { count.skipped++; continue; }
    const done = copyEach(dir, path.join(workspace, 'skills', name), filesUnder(dir));
    if (done.failed) count.failed++; else { count.copied++; names.push(name); }
  }
  return { ...count, names };
}

/** theme.css when the new folder has none. */
export function copyTheme(oldDir: string, dataDir: string): boolean {
  if (!existsSync(path.join(oldDir, 'theme.css'))) return false;
  return copyEach(oldDir, dataDir, ['theme.css']).copied === 1;
}

/** Old agents' own files: SYSTEM.md, HUMAN.md and skills/ in `<old>/agents/<folder>` (folder = id, or a number since 0.3.28). */
export function agentFolders(oldDir: string): Array<{ folder: string; system: boolean; human: boolean; skills: number; label?: string }> {
  const root = path.join(oldDir, 'agents');
  let names: string[] = [];
  try { names = readdirSync(root).sort(); } catch { return []; }
  return names.flatMap((folder) => {
    const dir = path.join(root, folder);
    try { if (!statSync(dir).isDirectory()) return []; } catch { return []; }
    const label = labelOf(path.join(dir, 'agent.json'));
    return [{
      folder, system: existsSync(path.join(dir, 'SYSTEM.md')), human: existsSync(path.join(dir, 'HUMAN.md')),
      skills: filesUnder(path.join(dir, 'skills')).filter((rel) => rel.endsWith('SKILL.md')).length, ...(label ? { label } : {}),
    }];
  });
}

/** agent.json's label, when it has one. */
function labelOf(file: string): string | undefined {
  try {
    const label = (JSON.parse(readFileSync(file, 'utf8')) as { label?: unknown }).label;
    return typeof label === 'string' && label.trim() ? label.trim() : undefined;
  } catch { return undefined; }
}

/** What else lies in the old folder that this version does not take over (see LEFT_ENTRIES). */
export function leftEntries(oldDir: string): Array<{ entry: string; what: string }> {
  return LEFT_ENTRIES.filter(({ entry }) => existsSync(path.join(oldDir, entry)));
}

/** True when the workspace lay inside the old folder (then its projects moved aside with it). */
export function workspaceInside(oldDir: string): boolean {
  try { return statSync(path.join(oldDir, 'workspace')).isDirectory(); } catch { return false; }
}
