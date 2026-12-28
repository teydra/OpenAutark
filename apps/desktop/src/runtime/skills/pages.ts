// 2.1.89: a skill's pages – top-level .md files beside SKILL.md (not SKILL.md or README.md), in no prompt, opened by
// `<skill>/<page>` (knowledge/open.ts). They layer along the viewer's route: the copy it sees, then the other copies and the
// overlay folders (a folder of the skill's name without SKILL.md in a writable root) of its own, its managers', the shared
// and the first built-in root – per page name the nearest. A page the viewer saves goes into its own copy, else into its own
// overlay folder, so a built-in or shared skill stays as it is (skills/service.ts savePage).
// Owns: the folder layering, the page list, one file inside the folders, the page file's text. Never: discovery, routes or the
// cache (skills/service.ts), or a file outside the skill's folders.

import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync, type Stats } from 'node:fs';
import path from 'node:path';
import type { SkillLesson, SkillPage } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { writeAtomic } from '../root/text-doc.ts';
import type { SkillInfo } from '../../shared/model/knowledge.ts';
import { parseFrontMatter } from './frontmatter.ts';
import { isPageFile, oneLine, pageText } from './skill-file.ts';
import { fallbackDescription } from '../../shared/text/external.ts';

type Copy = Pick<SkillInfo, 'name' | 'path' | 'ownerAgentId' | 'source'>;
interface WritableRoot { dir: string; readOnly: boolean; ownerAgentId?: string }

/**
 * The folders whose files make up the skill `visible.name` for a viewer with this chain (itself, then its managers), nearest
 * first. Ranks: own 0, each manager 1…, shared and imported, then the first built-in copy (the feed's folder is a whole copy
 * of the shipped one); another agent's copy counts only as the one the viewer sees.
 */
export function skillFolders(visible: Copy, copies: readonly Copy[], roots: readonly WritableRoot[], chain: readonly string[]): string[] {
  const rank = (owner: string | undefined, builtin: boolean): number => (owner ? chain.indexOf(owner) : chain.length + (builtin ? 0.5 : 0));
  const seen = rank(visible.ownerAgentId, visible.source === 'builtin');
  // Another agent's copy the viewer sees counts like a shared one: its own and its managers' overlays still come first.
  const layers: Array<{ dir: string; rank: number }> = [{ dir: visible.path, rank: seen < 0 ? chain.length : seen }];
  let builtin = visible.source === 'builtin';
  for (const copy of copies) {
    const at = rank(copy.ownerAgentId, copy.source === 'builtin');
    if (copy.name !== visible.name || copy.path === visible.path || at < 0) continue;
    if (copy.source === 'builtin') {
      if (builtin) continue;
      builtin = true;
    }
    layers.push({ dir: copy.path, rank: at });
  }
  for (const root of roots) {
    const at = rank(root.ownerAgentId, false);
    if (root.readOnly || at < 0) continue;
    const dir = path.join(root.dir, visible.name);
    if (!safeStat(path.join(dir, 'SKILL.md')) && safeStat(dir)?.isDirectory()) layers.push({ dir, rank: at });
  }
  layers.sort((a, b) => a.rank - b.rank); // stable: the visible copy first inside its rank, then root order
  return [...new Set(layers.map(layer => layer.dir))];
}

/** The pages in these folders, per page name the first folder's, alphabetical. */
export function folderPages(skill: string, folders: readonly string[]): SkillPage[] {
  const found = new Map<string, SkillPage>();
  for (const dir of folders) {
    for (const file of safeFiles(dir).filter(isPageFile)) {
      const name = file.slice(0, -3).toLowerCase();
      if (found.has(name)) continue;
      const full = path.join(dir, file);
      found.set(name, { skill, name, file: full, ...knownPage(full) });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** One file by its relative path, the first folder that has it; never an absolute path, `..`, or a link out of the folder. */
export function folderFile(folders: readonly string[], relative: string): string | undefined {
  const parts = relative.replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length || path.isAbsolute(relative) || parts.some(part => part === '..' || part === '.' || part.includes(':'))) return undefined;
  for (const dir of folders) {
    const candidate = path.join(dir, ...parts);
    if (!safeStat(candidate)?.isFile()) continue;
    try {
      const real = realpathSync(candidate); // not .native: the built-in folders sit in app.asar
      const base = realpathSync(dir);
      if (real !== base && real.startsWith(base + path.sep)) return candidate;
    } catch { /* next folder */ }
  }
  return undefined;
}

/**
 * Writes `<dir>/<page>.md`. A text with its own front matter is the whole file; else a given description heads it, or the
 * description of the page it replaces (`before`) is kept. Returns the file and the description it now has.
 */
export function writePage(dir: string, page: string, text: string, given: string, before?: SkillPage): { file: string; description: string } {
  const file = path.join(dir, `${page}.md`);
  const previous = before ? pageDetails(before.file, false) : undefined;
  if (previous?.lessonRevision || (file !== before?.file && safeStat(file) && pageDetails(file, false).lessonRevision)) {
    throw new WorkforceError('conflict', 'This page now holds a lesson. Reopen it and use lesson.revises.');
  }
  const description = oneLine(given);
  const ownHead = !description && /^\uFEFF?---\r?\n/.test(text);
  const kept = description || (!ownHead && previous ? previous.description : '');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, ownHead ? text : pageText(text, kept), 'utf8');
  described.delete(file);
  return { file, description: kept || pageDetails(file).description };
}

type Details = Pick<SkillPage, 'description' | 'lessonRevision' | 'lessonWhen'>;
const described = new Map<string, { key: string; details: Details }>();

/** Page metadata as it stands now, read once per revision (the catalogue lists pages on every prompt). */
function knownPage(file: string): Details {
  const stat = safeStat(file);
  if (!stat) return { description: '' };
  const key = `${stat.ino}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
  const known = described.get(file);
  if (known?.key === key) return known.details;
  if (described.size >= 2000) described.clear();
  const details = pageDetails(file);
  described.set(file, { key, details });
  return details;
}

/** A page's description: its front matter's, else (with `fallback`) its first heading and sentence. */
function pageDetails(file: string, fallback = true): Details {
  try {
    const raw = readFileSync(file, 'utf8');
    const { data, body } = parseFrontMatter(raw);
    const given = typeof data.description === 'string' ? oneLine(data.description) : '';
    const trigger = data['lesson-when'];
    const description = given || (fallback ? fallbackDescription(body) : '');
    if (typeof trigger !== 'string' || !oneLine(trigger)) return { description };
    return { description, lessonRevision: revisionOf(raw), lessonWhen: oneLine(trigger).slice(0, 180) };
  } catch {
    return { description: '' };
  }
}

const revisionOf = (raw: string) => createHash('sha256').update(raw).digest('hex').slice(0, 16);

/** A checked method is still a page. Scope is visible before opening it and inside it, including on a direct search hit.
 * Prepare it before creating a missing parent. A retry is harmless; a stale writer reopens the newer lesson first. */
export function planLesson(skill: string, page: string, text: string, lesson?: SkillLesson, before?: SkillPage) {
  if (!lesson) {
    if (before?.lessonRevision) throw new WorkforceError('conflict', `Open ${skill}/${page} and use lesson.revises to improve this method, or choose another page.`);
    return undefined;
  }
  const { when, except, check, revises } = lesson;
  if (![when, except, check].every(value => typeof value === 'string' && oneLine(value)) || when.length > 180 || except.length > 180 || check.length > 600) {
    throw new WorkforceError('bad_request', 'A lesson needs when it applies and where it does not (180 characters each), and a check that worked (600 characters).');
  }
  const lessonWhen = oneLine(when);
  const description = `When: ${lessonWhen} · Except: ${oneLine(except)}`;
  const raw = `---\nlesson-when: ${JSON.stringify(lessonWhen)}\ndescription: ${JSON.stringify(description)}\n---\n\n${description}\n\n${text.trim().replace(/\r\n/g, '\n')}\n\nCheck: ${check.trim()}\n`;
  const lessonRevision = revisionOf(raw);
  const conflict = () => new WorkforceError('conflict', `Open ${skill}/${page} again. Keep what still holds and pass its current revision in lesson.revises, or use a new page if this one is gone.`);
  if (before && !before.lessonRevision) throw new WorkforceError('conflict', `${skill}/${page} is an ordinary page. Choose a different name for the lesson.`);
  if (before?.lessonRevision !== revises && before?.lessonRevision !== lessonRevision) throw conflict();
  return (dir: string) => {
    const file = path.join(dir, `${page}.md`);
    const guard = () => {
      const current = lstatSync(file, { throwIfNoEntry: false });
      if (current && (!current.isFile() || file !== before?.file)) throw conflict();
      if (before && revisionOf(readFileSync(before.file, 'utf8')) !== before.lessonRevision) throw conflict();
    };
    if (before?.lessonRevision === lessonRevision) {
      guard();
      return { file: before.file, description, lessonRevision, lessonWhen };
    }
    writeAtomic(file, raw, undefined, guard);
    described.delete(file); // even on filesystems where two equal-sized writes can have the same timestamp
    return { file, description, lessonRevision, lessonWhen };
  };
}

function safeStat(file: string): Stats | undefined {
  try { return statSync(file); } catch { return undefined; }
}

/** The plain files of a folder, sorted ([] when it cannot be read). */
function safeFiles(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name).sort();
  } catch {
    return [];
  }
}
