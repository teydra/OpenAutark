// Skills as the one search (search.ts) indexes them: each skill's SKILL.md, and each of its pages on its own, so "skill:<name>/<page>"
// is found and opened (open.ts) without the whole skill. For an agent's own skills the pages come as the library lists them for it
// (SkillService.pages, nearest copy first – its notepad's pages among them, which live beside no SKILL.md) and only they are its
// hits; for any other skill, and before the library lists pages, the top-level .md files beside its SKILL.md are indexed only.
// Owns: which skill texts are indexed, their ids and versions. Never: writes a skill or decides which skills an agent has.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { SkillInfo } from '../../shared/model/knowledge.ts';
import { fallbackDescription } from '../../shared/text/external.ts';
import { parseFrontMatter } from '../skills/frontmatter.ts';
import type { WordDoc, WordText } from './words.ts';

/** Per skill: its folder's mtime and the pages it held then, so a folder is listed again only when it changed. */
export type PageCache = Map<string, { at: number; files: string[] }>;

/** Every skill's texts for `agentId`'s search: `docs` to index, `mine` the ids of its own skills and their pages as hits name them,
 *  `routed` the skills its route reaches (what a hint reads later). */
export function skillDocs(skills: RuntimeServices['skills'], agentId: string, cache: PageCache) {
  const docs: Array<WordDoc & { kind: 'skill' }> = [];
  const mine = new Map<string, { id: string }>();
  const routed = skills.list(agentId);
  const lessons: Array<{ id: string; when: string }> = [];
  const own = new Set(routed.map((info) => info.path));
  const added = new Set<string>();
  for (const info of skills.every?.() ?? routed) {
    const id = `skill:${info.path}`;
    docs.push({
      id, kind: 'skill', version: info.rev ?? String(info.updatedAt),
      text: () => {
        let body = '';
        try { body = readFileSync(path.join(info.path, 'SKILL.md'), 'utf8'); } catch { /* its name and description still count */ }
        return { title: info.name, description: info.description, body };
      },
    });
    if (own.has(info.path)) mine.set(id, { id: `skill:${info.name}` });
    const listed = own.has(info.path) ? listedPages(skills, info, agentId) : undefined;
    const pages = listed ?? pagesOf(info.path, id, cache)
      .map((page): SkillPageFile => ({ name: page.file.replace(/\.md$/i, ''), file: path.join(info.path, page.file), version: page.version }));
    for (const page of pages) {
      const pageId = `${id}/${page.file}`;
      if (added.has(pageId)) continue;
      added.add(pageId);
      docs.push({ id: pageId, kind: 'skill', version: page.version, text: () => pageText(info.name, page.file, page.description) });
      // A page is a hit only where the library lists pages: knowledge.open opens "<skill>/<page>" from that same release on, never
      // before – a hit it cannot open would only send the agent to "does not exist".
      if (listed) {
        const ref = `skill:${info.name}/${page.name}`;
        mine.set(pageId, { id: ref });
        if (page.lessonWhen) lessons.push({ id: ref, when: page.lessonWhen });
      }
    }
  }
  return { docs, mine, routed, lessons };
}

/** A skill's pages as the library lists them for `viewer`, nearest copy first (SkillService.pages, from 0.3.75); undefined
 *  without it, and the folder is read instead. Each page's version is its lesson revision or file mtime: the skill's rev stays when a page changes. */
function listedPages(skills: object, info: SkillInfo, viewer: string): SkillPageFile[] | undefined {
  const list = (skills as { pages?: (name: string, viewerId: string) => ListedPage[] }).pages;
  if (typeof list !== 'function') return undefined;
  let listed: ListedPage[];
  try { listed = list.call(skills, info.name, viewer); } catch { return undefined; }
  const seen = new Set<string>();
  return listed.flatMap((page) => {
    if (seen.has(page.name)) return []; // a nearer copy of the same page came first
    seen.add(page.name);
    const file = path.isAbsolute(page.file) ? page.file : path.join(info.path, page.file);
    const mtime = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    return mtime === undefined ? [] : [{
      name: page.name, file, version: page.lessonRevision ?? String(mtime),
      ...(page.description ? { description: page.description } : {}),
      ...(page.lessonWhen ? { lessonWhen: page.lessonWhen } : {}),
    }];
  });
}

/** A skill folder's pages: every top-level .md but SKILL.md and README.md, listed again only when the folder changed (a page added,
 *  removed or renamed changes its mtime), each page's version its own mtime. */
function pagesOf(folder: string, id: string, cache: PageCache): Array<{ file: string; version: string }> {
  const at = statSync(folder, { throwIfNoEntry: false })?.mtimeMs;
  if (at === undefined) return [];
  let files = cache.get(id)?.at === at ? cache.get(id)!.files : undefined;
  if (!files) {
    try {
      files = readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name) && !/^(skill|readme)\.md$/i.test(entry.name)).map((entry) => entry.name).sort();
    } catch { files = []; }
    cache.set(id, { at, files });
  }
  return files.flatMap((file) => {
    const mtime = statSync(path.join(folder, file), { throwIfNoEntry: false })?.mtimeMs;
    return mtime === undefined ? [] : [{ file, version: String(mtime) }];
  });
}

/** A skill page as the index holds it: "<skill> › <page>", the library's description, else its front matter's, else its heading
 *  and first sentence; its text. */
function pageText(skill: string, file: string, given?: string): WordText {
  const page = path.basename(file).replace(/\.md$/i, '');
  let source = '';
  try { source = readFileSync(file, 'utf8'); } catch { /* its name still counts */ }
  const { data, body } = parseFrontMatter(source);
  const description = given?.trim() || (typeof data.description === 'string' && data.description.trim() ? data.description.trim() : fallbackDescription(body));
  return { title: `${skill} › ${page}`, description, body };
}

/** A page as SkillService.pages lists it (part of the skill system, 0.3.75): `file` its path. */
interface ListedPage { skill: string; name: string; file: string; description?: string; lessonRevision?: string; lessonWhen?: string }
/** A page the index holds: its name in "skill:<name>/<page>", its file, its version (the file's mtime). */
interface SkillPageFile { name: string; file: string; version: string; description?: string; lessonWhen?: string }
