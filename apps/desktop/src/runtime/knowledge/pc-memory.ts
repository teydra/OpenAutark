// Gap b4 G6 (owner 20.12: "speichere das einfach irgendwo, wo es auch … neue Firma …", "weil der war in der letzten
// Company, die jetzt gelöscht ist", "Du weißt ja, wie meine Mutter heißt"): what the team knows about the person outlives
// one company. Notes about people and the person's own words – memory/people/** and memory/references/** – are kept once
// more in this PC's folder beside the companies ("<first> Companies/person-memory", like the logins folder: no company
// owns it, removing a company takes none with it). A company that starts for the first time with it brings in the notes
// it does not have yet (once: a marker in its memory folder), and from then on keeps its own notes of those folders there
// – at each start, at each write and forget. Only plain copies of Markdown files; the newer file wins, nothing else is
// changed. Not where the person is an employee of another firm (that company's notes are the firm's).
// Owns: that folder's place, which notes go there and the copying. Never: reads another company's folder, deletes a
// note of a company, or copies anything outside those two memory folders.

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { PC_MEMORY_FOLDER } from '../../shared/model/companies.ts'; // a reserved folder: never listed, started or woken as a company

/** This PC's folder of person notes beside the companies. */
export { PC_MEMORY_FOLDER };
/** The memory folders that are about the person, not about one company. */
export const PERSON_AREAS = ['people', 'references'] as const;
/** In a company's memory folder: it brought the PC's person notes in once (a dot name: search never sees it). */
const SEEDED = '.person-memory-seeded';

/** The PC-wide folder; undefined without AppInfo.companies (a test profile, headless). */
export function pcMemoryDir(app: Pick<AppInfo, 'companies'>): string | undefined {
  return app.companies ? path.join(app.companies.dir, PC_MEMORY_FOLDER) : undefined;
}

/** Whether a note's path (relative, '/') is a person note: a Markdown file in one of PERSON_AREAS. */
export function isPersonNote(rel: string): boolean {
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  return /\.md$/i.test(clean) && PERSON_AREAS.some((area) => clean.startsWith(`${area}/`)) && !clean.split('/').some((part) => part === '..' || part.startsWith('.'));
}

/** Every person note below `root`, as relative '/' paths. */
function personNotes(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    let items: import('node:fs').Dirent[];
    try { items = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of items) {
      if (item.name.startsWith('.')) continue;
      const next = `${rel}/${item.name}`;
      if (item.isDirectory()) walk(path.join(dir, item.name), next);
      else if (item.isFile() && isPersonNote(next)) out.push(next);
    }
  };
  for (const area of PERSON_AREAS) walk(path.join(root, area), area);
  return out;
}

const mtime = (file: string): number => { try { return statSync(file).mtimeMs; } catch { return -1; } };

/** Copies `rel` from one tree to the other when it is missing there or older there (`onlyMissing`: only when missing). */
function copy(fromRoot: string, toRoot: string, rel: string, onlyMissing = false): boolean {
  const from = path.join(fromRoot, ...rel.split('/'));
  const to = path.join(toRoot, ...rel.split('/'));
  const there = mtime(to);
  if (there >= 0 && (onlyMissing || there + 1 >= mtime(from))) return false; // within a millisecond is the same version (a copy carries its source's time)
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(from, to);
  const source = statSync(from);
  utimesSync(to, source.atimeMs / 1000, source.mtimeMs / 1000); // the copy keeps its note's time: a note just brought in is not newer than its source
  return true;
}

/** One note written in a company: its copy in the PC folder (a person note only). */
export function keepPersonNote(root: string, pcDir: string, rel: string): void {
  if (isPersonNote(rel) && existsSync(path.join(root, ...rel.split('/')))) copy(root, pcDir, rel);
}

/** One note forgotten in a company: its copy in the PC folder goes too, so a new company does not bring it back. */
export function forgetPersonNote(pcDir: string, rel: string): void {
  if (isPersonNote(rel)) rmSync(path.join(pcDir, ...rel.split('/')), { force: true });
}

/**
 * At a company's start: the first time, the PC's person notes it lacks come in; then its own person notes go to the PC
 * folder where they are newer. Returns how many came in and went out.
 */
export function syncPersonMemory(root: string, pcDir: string): { brought: number; kept: number } {
  let brought = 0;
  let kept = 0;
  const marker = path.join(root, SEEDED);
  if (!existsSync(marker)) {
    for (const rel of personNotes(pcDir)) if (copy(pcDir, root, rel, true)) brought++;
    mkdirSync(root, { recursive: true });
    writeFileSync(marker, `Person notes of ${pcDir} brought in once.\n`);
  }
  for (const rel of personNotes(root)) if (copy(root, pcDir, rel)) kept++;
  return { brought, kept };
}
