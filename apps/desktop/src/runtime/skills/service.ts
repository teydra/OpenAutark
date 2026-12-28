// The skill library: agentskills.io skills (folders with SKILL.md: front matter name + description, optional
// `metadata.modes` or top-level `modes`) from five places, highest precedence first:
//   main     <data>/agents/<id>/skills/<name>/SKILL.md          (an agent's Main Skills, agent-core/)
//   agent    <workspace>/agents/<slug>/skills/<name>/SKILL.md   (an agent's own skills)
//   user     <workspace>/skills/<name>/SKILL.md                  (the shared library, editable by the person and agents)
//   imported ~/.codex/skills, ~/.claude/skills                   (read-only, listed as 'user')
//   builtin  <data>/feed/skills/<name>/SKILL.md, then <resources>/skills/<name>/SKILL.md (a newer one from the signed text feed, else shipped; read-only)
// A skill is a plain folder: an agent writes or changes SKILL.md like any file and the next read sees it (mtime
// cache). B-066 routes (owner: "der ganze Baum" under a manager): a name means, for a viewer, its own skill, else the
// nearest manager's up its chain, else the shared one, else the built-in one – so an own copy changes nothing for anyone
// outside that agent's tree. Without a viewer (the person's lists): shared, then built-in. Another agent's own skill is
// still loadable by name when nothing nearer carries it. The per-mode index lists what the viewer's route reaches
// (CTX4 order: up to INDEX_CAP explicit first, then alphabetical; over the cap explicit, then tagged for the mode,
// then the agent's own, then the untagged rest – each alphabetical, so the stable prompt prefix stays byte-identical).
// Main Skills are listed in their owner's own prompt section (mainFor, agent-core/prompt.ts), so the index leaves
// them out. `metadata.always: true` (few, important skills) puts name and description into every prompt that route
// reaches (alwaysFor). invalidate() makes the next read check the folders again. B-078: a description is optional – a skill
// without one shows its heading and first sentence (shared/text/external.ts) until knowledge/describe.ts writes one.
// B-085: save writes `derived-from` (skill-file.ts) and keeps it on a re-save.
// 2.1.89: pages – top-level .md files beside SKILL.md, in no prompt, layered along the route (skills/pages.ts); savePage writes
// the viewer's page into its own copy or overlay folder. `metadata.replaces` names the old skills a merged one took in:
// resolve() and the index read an old name as that skill (and its page); get() stays exact.
// Owns: discovery with an mtime-validated cache, routes, load (by name, or one copy by its id), save (with the skill's modes and
// derived-from), pages and their files, import of an agent file's skills, remove, the per-mode index. Never: puts skill bodies or
// pages into the index (descriptions only; bodies load on demand), treats a skill text as a permission, or writes into builtin/imported folders.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, type Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Clock, Logger, Paths, SkillImportInput, SkillPage, SkillPageSaveInput, SkillSaveInput, SkillService } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo, SkillInfo } from '../../shared/model/knowledge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { parseFrontMatter } from './frontmatter.ts';
import { derivedFromOf, isPageFile, mergeDerived, modeKeys, oneLine, skillAlways, skillModes, skillReplaces, skillText, withoutWindow } from './skill-file.ts';
import { skillLink, storeLinkedSkill } from './install-storage.ts';
import { folderFile, folderPages, skillFolders, planLesson, writePage } from './pages.ts';
import { fallbackDescription } from '../../shared/text/external.ts';

export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const INDEX_CAP = 30; // skill descriptions per prompt (beyond: knowledge.find)
const CACHE_MS = 3000;
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/; // Windows opens these as devices, not files
/** A concrete copy's id (SkillInfo.id): the hash of its SKILL.md path, so a client names a copy without sending a path. */
const skillId = (file: string): string => createHash('sha256').update(path.resolve(file)).digest('hex');

interface Root {
  dir: string;
  source: SkillInfo['source'];
  readOnly: boolean;
  ownerAgentId?: string;
  main?: boolean;
}

interface Entry {
  info: SkillInfo;
  file: string;
  readOnly: boolean;
}

export interface SkillServiceOptions {
  paths: Pick<Paths, 'workspace' | 'resources'>;
  /** KI-Texte: the folder of the built-in skills the text feed brought newer, while it is on (texts/standard.ts skillsDir). */
  feedSkills?: () => string | undefined;
  clock: Clock;
  log?: Logger;
  home?: string; // for ~/.codex/skills and ~/.claude/skills (default os.homedir(); '' disables)
  /** Folder slug of an agent under <workspace>/agents (default: the agent id). */
  agentSlug?: (agentId: string) => string;
  /** Agent id for a folder slug (default: the slug itself). */
  agentForSlug?: (slug: string) => string | undefined;
  /** The agents' Main Skills folders (agent-core/layout.ts) and the folder of one agent; absent = none. */
  mainRoots?: () => Array<{ dir: string; ownerAgentId: string }>;
  mainDir?: (agentId: string) => string;
  /** The agent's managers, nearest first (org chain): their skills reach everyone below them. Absent: none. */
  chain?: (agentId: string) => readonly string[];
}

export class SkillLibrary implements SkillService {
  private options: SkillServiceOptions;
  private cache?: { at: number; entries: Entry[] };
  private pageCache = new Map<string, { at: number; pages: SkillPage[] }>();

  constructor(options: SkillServiceOptions) {
    this.options = options;
  }

  /** One skill per name, as `viewerId`'s route resolves it (no viewer: the person's view). */
  list(viewerId?: string): SkillInfo[] {
    return [...this.visible(viewerId).values()].map(entry => entry.info).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every copy, by name: the person's page shows an agent's own copy beside the shared one it stands in for. */
  every(): SkillInfo[] {
    return this.entries().map(entry => entry.info).sort((a, b) => a.name.localeCompare(b.name));
  }

  get(name: string, viewerId?: string): { info: SkillInfo; body: string } | undefined {
    const entry = this.visible(viewerId).get(name);
    if (!entry) return undefined;
    try {
      return { info: entry.info, body: withoutWindow(parseFrontMatter(readFileSync(entry.file, 'utf8')).body) }; // what an agent reads: no feed window
    } catch {
      return undefined;
    }
  }

  /**
   * One concrete copy by its id (Settings › Skills where no file tab opens it), read against fresh discovery – never a client
   * path; a copy reached through a junction or link is not read for another device.
   */
  open(id: string): { info: SkillInfo; body: string } {
    this.invalidate();
    const entry = this.entries().find(entry => entry.info.id === id);
    try {
      if (entry && realpathSync(entry.file) === path.resolve(entry.file)) return { info: entry.info, body: parseFrontMatter(readFileSync(entry.file, 'utf8')).body };
    } catch { /* removed since discovery: the same answer */ }
    throw new WorkforceError('not_found', 'This skill is missing or its location changed.');
  }

  save(input: SkillSaveInput): SkillInfo {
    let name = input.name.trim();
    if (!SKILL_NAME.test(name)) throw new WorkforceError('bad_request', 'Skill names are lowercase letters, digits and hyphens.');
    if (!input.body.trim()) throw new WorkforceError('bad_request', 'A skill needs instructions. Nothing was saved.');
    // B-078 D12: a description is not typed by hand any more – without one the body's heading and first sentence stand in until
    // knowledge/describe.ts writes a generated one; a refused save would only lose the skill.
    const description = oneLine(input.description ?? '') || fallbackDescription(input.body) || name.replace(/-/g, ' ');
    const chosen = input.modes ? modeKeys(input.modes) : undefined;
    const viewer = input.ownerAgentId;
    const imported = input.linkedImport;
    if (imported && (!viewer || input.main)) throw new WorkforceError('bad_request', 'A link must install as the agent’s own skill.');
    if (imported) this.invalidate();
    const previousLink = imported && this.entries().find(entry =>
      entry.info.ownerAgentId === viewer && entry.info.source === 'agent' && !entry.info.main &&
      !entry.readOnly && derivedFromFile(entry.file).includes(skillLink(imported.url)));
    if (previousLink) name = previousLink.info.name;
    const existing = this.visible(viewer).get(name);
    if (imported && existing !== previousLink && existing) {
      throw new WorkforceError('conflict', 'A different skill already uses that name. Nothing was replaced.');
    }
    const own = existing?.info.source === 'agent' && existing.info.ownerAgentId === viewer;
    if (input.main && own && !existing.info.main) throw new WorkforceError('conflict', `The name '${name}' is taken by another skill of this agent. Choose another name.`);
    // Saved where it is when it is the saver's own or the shared one; a manager's, colleague's or built-in skill gets an own copy.
    const inPlace = existing && !existing.readOnly && (input.main ? own : own || !viewer || existing.info.source !== 'agent');
    const dir = inPlace ? existing.info.path : path.join(input.main ? this.mainBase(viewer) : viewer
      ? path.join(this.agentDir(viewer), 'skills')
      : path.join(this.options.paths.workspace, 'skills'), name);
    this.refuseOtherSkill(dir, name);
    const kept = existing ? derivedFromFile(existing.file) : []; // B-085: a re-save keeps where the skill came from
    const derived = input.derivedFrom ? mergeDerived(kept, input.derivedFrom.map(oneLine).filter(Boolean)) : kept;
    const mainFile = skillText(name, description, input.body, chosen ?? existing?.info.modes ?? [], existing?.info.always === true,
      imported ? [skillLink(imported.url), ...derived.filter(item => item !== skillLink(imported.url))] : derived,
      inPlace && existsSync(existing.file) ? readFileSync(existing.file, 'utf8') : '');
    if (imported) storeLinkedSkill(dir, mainFile, imported.documents, Boolean(previousLink));
    else {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'SKILL.md'), mainFile, 'utf8');
    }
    return this.reread(name, dir, viewer);
  }

  /** An agent file's skill as the owner's own, under a free name (a taken name gets -2, -3 …). */
  importSkill(input: SkillImportInput): SkillInfo {
    const description = oneLine(input.description);
    if (!SKILL_NAME.test(input.name) || !description) throw new WorkforceError('bad_request', 'This skill has no valid name or description.');
    const modes = modeKeys(input.modes);
    const base = input.main ? this.mainBase(input.ownerAgentId) : input.ownerAgentId ? path.join(this.agentDir(input.ownerAgentId), 'skills') : path.join(this.options.paths.workspace, 'skills');
    const name = this.freeName(input.name, base);
    const dir = path.join(base, name);
    mkdirSync(dir, { recursive: true });
    try {
      writeFileSync(path.join(dir, 'SKILL.md'), skillText(name, description, input.body, modes), { encoding: 'utf8', flag: 'wx' });
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      throw error;
    }
    return this.reread(name, dir, input.ownerAgentId);
  }

  remove(name: string): void {
    const entry = this.visible().get(name);
    if (!entry) throw new WorkforceError('not_found', `Skill '${name}' not found.`);
    if (entry.readOnly) throw new WorkforceError('bad_request', `Skill '${name}' is built in or imported from another tool's folder; change a copy in <workspace>/skills instead.`);
    this.refuseOtherSkill(entry.info.path, name);
    rmSync(entry.info.path, { recursive: true, force: true });
    this.invalidate();
  }

  /**
   * 2.1.89: the skill a name means for this viewer – its own name first, else the merged skill whose `metadata.replaces`
   * took the old name in (any copy along the route: an own copy written later need not repeat the list).
   */
  resolve(name: string, viewerId?: string): { name: string; page?: string } | undefined {
    const wanted = name.trim().toLowerCase();
    const visible = this.visible(viewerId);
    if (visible.has(wanted)) return { name: wanted };
    const chain = viewerId ? this.chainOf(viewerId) : [];
    const reachable = (entry: Entry) => !entry.info.ownerAgentId || chain.includes(entry.info.ownerAgentId);
    const takes = (entry: Entry) => !!entry.info.replaces && Object.hasOwn(entry.info.replaces, wanted);
    const taker = this.entries().filter(reachable).find(entry => takes(entry) && visible.has(entry.info.name));
    if (!taker) return undefined;
    const page = taker.info.replaces![wanted];
    return page ? { name: taker.info.name, page } : { name: taker.info.name };
  }

  /** 2.1.89: the skill's pages along the viewer's route – per page name the nearest copy's – alphabetical (skills/pages.ts). */
  pages(name: string, viewerId?: string): SkillPage[] {
    const key = `${viewerId ?? ''}|${name}`;
    const now = this.options.clock.now();
    const cached = this.pageCache.get(key);
    if (cached && now - cached.at < CACHE_MS) return cached.pages;
    const pages = folderPages(name, this.folders(name, viewerId));
    this.pageCache.set(key, { at: now, pages });
    return pages;
  }

  /** 2.1.89: one file of the skill's folders by its relative path (nearest copy first); never one outside them. */
  file(name: string, relative: string, viewerId?: string): string | undefined {
    return folderFile(this.folders(name, viewerId), relative);
  }

  /** Save a page or checked method in the viewer's copy or overlay, creating a missing parent first. */
  savePage(input: SkillPageSaveInput): SkillPage & { created: boolean } {
    const viewer = input.ownerAgentId;
    const page = input.page.trim().toLowerCase().replace(/\.md$/i, '');
    if (!SKILL_NAME.test(page) || !isPageFile(`${page}.md`) || DEVICE_NAME.test(page)) throw new WorkforceError('bad_request', 'Page names are lowercase letters, digits and hyphens; skill, readme and Windows device names (con, nul, com1 …) are taken.');
    if (!input.text.trim()) throw new WorkforceError('bad_request', 'A page needs text. Nothing was saved.');
    if (input.lesson) this.invalidate(); // see hand edits before deciding which page to revise
    const name = this.resolve(input.name, viewer)?.name ?? input.name.trim().toLowerCase();
    if (!SKILL_NAME.test(name)) throw new WorkforceError('bad_request', 'Skill names are lowercase letters, digits and hyphens.');
    const skill = this.visible(viewer).get(name);
    const own = skill && !skill.readOnly && (viewer ? skill.info.source === 'agent' && skill.info.ownerAgentId === viewer : skill.info.source === 'user');
    const dir = own ? skill.info.path : viewer ? path.join(this.agentDir(viewer), 'skills', name) : path.join(this.options.paths.workspace, 'skills', name);
    if (!own) this.refuseOtherSkill(dir, name);
    // An overlay can outlive a removed parent. Check it before writing even a stub.
    const before = (skill ? this.pages(name, viewer) : folderPages(name, [dir])).find(one => one.name === page);
    const learn = planLesson(name, page, input.text, input.lesson, before);
    if (!skill) {
      // The first case can change later. The parent describes the work, not yesterday's method.
      const description = oneLine(input.description ?? '') || (learn ? `Checked methods for ${name.replace(/-/g, ' ')}.` : fallbackDescription(input.text) || page.replace(/-/g, ' '));
      this.save({ name, description, body: `# ${name}\n\nMy pages on ${name.replace(/-/g, ' ')}; each opens with knowledge.open ${name}/<page>.`, ownerAgentId: viewer });
    }
    const written = learn ? learn(dir) : writePage(dir, page, input.text, input.description ?? '', before);
    this.pageCache.clear();
    return { skill: name, name: page, ...written, created: !skill };
  }

  indexFor(agent: Agent, mode: ModeInfo): SkillInfo[] {
    // 2.1.89: an old name (a mode's or agent's list written before a merge) counts as the skill that took it in.
    const explicit = new Set([...mode.skills, ...agent.skills].map(name => this.resolve(name, agent.id)?.name ?? name));
    // No `modes` front matter = useful in every mode; otherwise only in the listed modes (`modes: [none]`, a key no mode
    // has: in no mode's index – G1, the app's own skills; knowledge.find with a query and knowledge.open still reach it). Skills of
    // agents outside the viewer's chain stay out (they are still loadable by name); own Main Skills have their own section (mainFor).
    const usable = this.routed(agent).filter(info => explicit.has(info.name) || info.modes.length === 0 || info.modes.includes(mode.key));
    // list() is alphabetical and sort() is stable: every tier stays alphabetical (stable prompt prefix).
    if (usable.length <= INDEX_CAP) return usable.sort((a, b) => Number(explicit.has(b.name)) - Number(explicit.has(a.name)));
    // Over the cap untagged (imported, user) skills must not push the mode's own ones out.
    const tier = (info: SkillInfo): number => (explicit.has(info.name) ? 0 : info.modes.includes(mode.key) ? 1 : info.source === 'agent' ? 2 : 3);
    return usable.sort((a, b) => tier(a) - tier(b)).slice(0, INDEX_CAP);
  }

  /** The agent's own Main Skills, alphabetical – its prompt lists them all (agent-core/prompt.ts). */
  mainFor(agent: Agent): SkillInfo[] {
    return this.entries().map(entry => entry.info).filter(info => info.main === true && info.ownerAgentId === agent.id).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The `metadata.always` skills this viewer's route reaches in this mode, alphabetical and few: their descriptions stand in every prompt. */
  alwaysFor(agent: Agent, mode: ModeInfo): SkillInfo[] {
    return this.routed(agent).filter(info => info.always === true && (info.modes.length === 0 || info.modes.includes(mode.key))); // one cap for the whole always set: knowledge/always.ts
  }

  /** The next read checks folder contents and file revisions again at once. */
  invalidate(): void {
    if (this.cache) this.cache.at = Number.NEGATIVE_INFINITY;
    this.pageCache.clear();
  }

  /** 2.1.89: the folders whose files make up the skill `name` for this viewer, nearest first (skills/pages.ts skillFolders). */
  private folders(name: string, viewerId?: string): string[] {
    const visible = this.visible(viewerId).get(name);
    return visible ? skillFolders(visible.info, this.entries().map(entry => entry.info), this.roots(), viewerId ? this.chainOf(viewerId) : []) : [];
  }

  /** The viewer plus its managers, nearest first. */
  private chainOf(viewerId: string): string[] {
    try { return [viewerId, ...(this.options.chain?.(viewerId) ?? [])]; } catch { return [viewerId]; }
  }

  /** One entry per name: the viewer's own, each manager's up its chain, shared, built in; other agents' last, so they hide nothing. */
  private visible(viewerId?: string): Map<string, Entry> {
    const chain = viewerId ? this.chainOf(viewerId) : [];
    const rank = (entry: Entry): number => {
      const owner = entry.info.ownerAgentId;
      if (!owner) return chain.length;
      const near = chain.indexOf(owner);
      return near >= 0 ? near : chain.length + 1;
    };
    const best = new Map<string, { entry: Entry; rank: number }>();
    for (const entry of this.entries()) { // root order inside one rank: main before agent, shared before imported before built in
      const at = rank(entry);
      const known = best.get(entry.info.name);
      if (!known || at < known.rank) best.set(entry.info.name, { entry, rank: at });
    }
    return new Map([...best].map(([name, found]) => [name, found.entry]));
  }

  /** What this viewer's route reaches, alphabetical: no skills of agents outside its chain and not its own Main Skills (their own section). */
  private routed(agent: Agent): SkillInfo[] {
    const chain = new Set(this.chainOf(agent.id));
    return this.list(agent.id).filter(info => (info.source !== 'agent' || chain.has(info.ownerAgentId ?? '')) && !(info.main && info.ownerAgentId === agent.id));
  }

  /** The destination's SKILL.md as it stands now – not the cached list – decides: another skill's file is never written over or deleted. */
  private refuseOtherSkill(dir: string, name: string): void {
    const file = path.join(dir, 'SKILL.md');
    if (!existsSync(file)) return;
    const folder = path.basename(realpathSync.native(dir)); // the folder's own spelling: Windows matches any case
    const held = declaredName(parseFrontMatter(readFileSync(file, 'utf8')).data, folder);
    if (held === name) return;
    this.cache = undefined;
    throw new WorkforceError('conflict', `The folder '${folder}' holds the skill '${held}', so it was left as it is.`);
  }

  private reread(name: string, dir: string, viewerId?: string): SkillInfo {
    // Even on a filesystem with coarse timestamps the skill just written must be read back.
    if (this.cache) this.cache.entries = this.cache.entries.filter(entry => entry.info.path !== dir);
    this.invalidate();
    const saved = this.visible(viewerId).get(name);
    if (!saved) throw new WorkforceError('internal', 'Skill was written but could not be read back.');
    return saved.info;
  }

  /** `name`, else `name-2`, `name-3` … – free among all listed skills and folders in `base`. */
  private freeName(name: string, base: string): string {
    const taken = (candidate: string) => this.entries().some(entry => entry.info.name === candidate) || existsSync(path.join(base, candidate));
    for (let index = 1; index < 1000; index++) {
      const suffix = index === 1 ? '' : `-${index}`;
      const candidate = `${name.slice(0, 64 - suffix.length).replace(/-+$/, '')}${suffix}`;
      if (!taken(candidate)) return candidate;
    }
    throw new WorkforceError('conflict', `No free name for skill '${name}'.`);
  }

  // ---------------------------------------------------------------- discovery

  private mainBase(agentId: string | undefined): string {
    if (!agentId || !this.options.mainDir) throw new WorkforceError('bad_request', 'A Main Skill needs its agent.');
    return this.options.mainDir(agentId);
  }

  private agentDir(agentId: string): string {
    const slug = this.options.agentSlug?.(agentId) ?? agentId;
    if (!/^[A-Za-z0-9_.-]+$/.test(slug) || slug.includes('..')) throw new WorkforceError('bad_request', 'Invalid agent folder.');
    return path.join(this.options.paths.workspace, 'agents', slug);
  }

  private roots(): Root[] {
    const roots: Root[] = (this.options.mainRoots?.() ?? []).map(root => ({ ...root, source: 'agent' as const, readOnly: false, main: true }));
    const agentsDir = path.join(this.options.paths.workspace, 'agents');
    for (const slug of safeReaddir(agentsDir)) {
      const ownerAgentId = this.options.agentForSlug ? this.options.agentForSlug(slug) : slug;
      if (ownerAgentId) roots.push({ dir: path.join(agentsDir, slug, 'skills'), source: 'agent', readOnly: false, ownerAgentId });
    }
    roots.push({ dir: path.join(this.options.paths.workspace, 'skills'), source: 'user', readOnly: false });
    const home = this.options.home ?? os.homedir();
    if (home) {
      roots.push({ dir: path.join(home, '.codex', 'skills'), source: 'user', readOnly: true });
      roots.push({ dir: path.join(home, '.claude', 'skills'), source: 'user', readOnly: true });
    }
    // KI-Texte 02.12.2026: a built-in skill the text feed brought newer stands for the shipped one of its name (texts/feed-skills.ts).
    const feed = this.options.feedSkills?.();
    if (feed) roots.push({ dir: feed, source: 'builtin', readOnly: true });
    roots.push({ dir: path.join(this.options.paths.resources, 'skills'), source: 'builtin', readOnly: true });
    return roots;
  }

  /** Recheck revisions in root order. One edit must not reread every other skill on the hub thread. */
  private entries(): Entry[] {
    const now = this.options.clock.now();
    if (this.cache && now - this.cache.at < CACHE_MS) return this.cache.entries;
    const previous = new Map(this.cache?.entries.map(entry => [entry.file, entry]));
    const entries: Entry[] = [];
    const builtin = new Set<string>(); // the feed's copy comes before the shipped one
    for (const root of this.roots()) {
      const names = root.source === 'builtin' ? builtin : new Set<string>();
      for (const folder of safeReaddir(root.dir)) {
        const file = path.join(root.dir, folder, 'SKILL.md');
        const stat = safeStat(file);
        if (!stat) continue;
        // A copy can keep mtime and size; the change time (ctime) moves with every write.
        const rev = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
        let entry = previous.get(file);
        if (!entry || entry.info.rev !== rev || entry.info.ownerAgentId !== root.ownerAgentId ||
          entry.info.source !== root.source || entry.info.main !== root.main || entry.readOnly !== root.readOnly) {
          try {
            const { data, body } = parseFrontMatter(readFileSync(file, 'utf8'));
            const given = typeof data.description === 'string' ? data.description.replace(/\s+/g, ' ').trim() : '';
            const info: SkillInfo = {
              id: skillId(file), readOnly: root.readOnly, name: declaredName(data, folder), description: given || fallbackDescription(body),
              source: root.source, ownerAgentId: root.ownerAgentId, path: path.dirname(file), modes: skillModes(data), updatedAt: Math.round(stat.mtimeMs), rev,
            };
            if (root.main) info.main = true;
            if (skillAlways(data)) info.always = true;
            const replaces = skillReplaces(data);
            if (Object.keys(replaces).length) info.replaces = replaces;
            entry = { file, readOnly: root.readOnly, info };
          } catch (error) {
            this.options.log?.warn('skill could not be read', { file, error: String(error) });
            continue;
          }
        }
        if (names.has(entry.info.name)) continue; // two folders of one root carry this name: the first counts
        names.add(entry.info.name);
        entries.push(entry);
      }
    }
    // 2.1.89: a built-in name another built-in skill took in (metadata.replaces) is gone, also from a feed folder not yet renewed.
    const taken = new Set(entries.filter(entry => entry.info.source === 'builtin').flatMap(entry => Object.keys(entry.info.replaces ?? {}).filter(old => old !== entry.info.name)));
    this.cache = { at: now, entries: taken.size ? entries.filter(entry => entry.info.source !== 'builtin' || !taken.has(entry.info.name)) : entries };
    return this.cache.entries;
  }
}

/** A skill's name: its front matter's, else its folder's. */
const declaredName = (data: Record<string, unknown>, folder: string): string => (typeof data.name === 'string' && data.name.trim() ? data.name.trim() : folder);

function safeReaddir(dir: string): string[] {
  try {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  } catch {
    return [];
  }
}

function safeStat(file: string): Stats | undefined {
  try { return statSync(file); } catch { return undefined; }
}

/** The derived-from items of a SKILL.md ([] when it has none or cannot be read). */
export function derivedFromFile(file: string): string[] {
  try { return derivedFromOf(parseFrontMatter(readFileSync(file, 'utf8')).data); } catch { return []; }
}
