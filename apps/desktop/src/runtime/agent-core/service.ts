// AgentCore (wave 3; Schlank 26.11.2026: the one copy): SYSTEM.md in each agent's core folder (layout.ts) is where the
// agent's instructions live – no table, list, event or synced row carries a copy:
//   - read() is the one function every reader uses (the prompt of a turn, the agent page through agents.instructions,
//     an export, the tools): one stat, the file read again only when its change time or size moved (store.ts);
//   - write() is the one way the app changes them (OrgService: agents.update, the agents.update tool, a standard
//     update, a revert) – atomic, right after the row in its transaction (Einfach-Runde 2 point 1: a refused row never
//     reaches the file); a failed write rolls the edit back (an editor's stale draft is
//     refused before that: agents.update `base`, root/text-doc.ts staleBase); the same text writes nothing;
//   - an edit on disk (an editor, a script, a linked PC's file through devices/sync/kinds/files.ts) is simply the new text;
//     the data folder watcher (watchCoreFolders below → runtime/root/watcher.ts, the owner of <data>/agents) tells
//     'agentCore.changed', so the agent page follows;
//   - a too large, non-UTF-8, unreadable or linked SYSTEM.md leaves the text read last while the app runs in use with a
//     quiet notice (store.ts); one that was removed is written again from that text when the watcher hands the removal
//     over (putBack: deleting the file never drops the instructions – a removal the file sync brought from a linked PC
//     neither, the file travels back there). Without a text read in this run (removed or a problem file while the app
//     was closed, a linked PC's file still on its way) there are none until the file is usable, and nothing writes one
//     for it (an edit of nothing but the old standard comment is not written either, org/service.ts: such a file would
//     be the newer one and replace the real text on every linked PC, or push a problem file aside);
//   - an id that cannot name a folder has no instructions (no app id is one).
// Main Skills (<folder>/skills) belong to the skill library (skills/service.ts mainRoots); a change on disk
// invalidates it, then 'skills.changed' tells every listener. A watcher an error stopped is armed again on the next use
// (RootWatcher.ensure).
// B-044: the agent's home project (home.ts – `home` in agent.json): read, judged, set or cleared here (an edit on
// disk too: 'agentCore.changed'); its skills are listed from the home folder (untrusted, bounded, cached).
// An agent's standing text is SYSTEM.md alone; a HUMAN.md of an earlier version moves into it once (foldHuman).
// Owns: these rules. Never: stores instructions anywhere else, treats file text as a permission, or polls.

import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import type { Bus } from '../bus.ts';
import type { Clock, Logger, OrgService } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { AGENT_CORE_DIR, MAX_SYSTEM_MD, type AgentCoreInfo, type AgentHome, CORE_MANIFEST, MAIN_SKILLS_DIR, SYSTEM_FILE } from '../../shared/model/agent-core.ts';
import type { SkillInfo } from '../../shared/model/knowledge.ts';
import type { Agent } from '../../shared/model/org.ts';
import { agentFolder, coreRoot, isCoreFolderName, mainSkillsDir, mainSkillsSignature, systemText } from './layout.ts';
import { canonical } from '../root/text-doc.ts';
import type { RootWatcher } from '../root/watcher.ts';
import { mainSkillProblems } from './info.ts';
import { FolderStore } from './store.ts';
import { AgentHomes, type HomePaths } from './home.ts';
import { ROOT_AGENTS } from '../root/layout.ts';

export { REJECTED_FILE } from './store.ts';

export interface AgentCoreDeps {
  dataDir: string;
  org: () => OrgService;
  /** The skill library (SkillLibrary): skills as a viewer's route sees them, an agent's enabled Main Skills, a fresh look. */
  skills: () => { list(viewerId?: string): SkillInfo[]; mainFor(agent: Agent): SkillInfo[]; invalidate?(): void } | undefined;
  bus: Pick<Bus, 'emit' | 'on'>;
  clock: Clock;
  log: Logger;
  /** The data folder watcher (compose: s.rootWatcher; absent = no live pick-up: a change is seen at the next read). */
  root?: Pick<RootWatcher, 'register' | 'ensure' | 'flush' | 'wrote'>;
  paths?: HomePaths; // B-044: the folders homes are resolved against (no paths = no home projects: fakes)
}

export class AgentCore {
  private readonly deps: AgentCoreDeps;
  private readonly store: FolderStore;
  private offWatch?: () => void;
  private offUpserted?: () => void;
  /** B-044: the home projects (home.ts) – state, the folder turns start in (usable), its skills (skillsIn). */
  readonly homes: AgentHomes;

  constructor(deps: AgentCoreDeps) {
    this.deps = deps;
    this.store = new FolderStore({ ...deps, writes: deps.root });
    this.homes = new AgentHomes({ dataDir: deps.dataDir, paths: deps.paths, clock: deps.clock });
  }

  /** Each agent's folder looked at once (its notice, agent.json and Main Skills as found), then live pick-up. */
  start(): { agents: number; notices: number } {
    mkdirSync(coreRoot(this.deps.dataDir), { recursive: true, mode: 0o700 });
    if (this.deps.root && !this.offWatch) this.offWatch = watchCoreFolders(this.deps.root, (agentId, change) => this.changed(agentId, change));
    let agents = 0;
    let notices = 0;
    for (const agent of this.deps.org().list({ includeArchived: true })) {
      agents++;
      this.foldHuman(agent.id);
      this.read(agent.id);
      if (this.store.state(agent.id).notice) notices++;
      if (!isCoreFolderName(agent.id)) continue;
      this.store.knownManifest(agent.id); // a rename after a restart still rewrites agent.json
      this.store.state(agent.id).skillsSig ??= mainSkillsSignature(this.deps.dataDir, agent.id);
    }
    this.offUpserted = this.deps.bus.on('agent.upserted', (agent) => this.store.refreshManifest(agent));
    this.deps.log.info('agent folders ready', { agents, notices });
    return { agents, notices };
  }

  stop(): void {
    this.offWatch?.();
    this.offWatch = undefined;
    this.offUpserted?.();
    this.offUpserted = undefined;
  }

  /** Hands over pending folder events now (tests). */
  flush(): void {
    if (this.offWatch) this.deps.root?.flush(AGENT_CORE_DIR);
  }

  /** The agent's instructions now: SYSTEM.md's text, else the text read last while the app runs ('' without one). */
  read(agentId: string): string {
    if (!isCoreFolderName(agentId)) { this.store.setNotice(agentId, 'no-folder'); return ''; }
    this.ensureWatching();
    const state = this.store.state(agentId);
    const read = this.store.safeCheck(agentId);
    if (read.kind === 'ok') {
      state.text = read.text;
      this.store.setNotice(agentId, undefined);
      return read.text;
    }
    // Missing is named only where the agent has (or had in this run) a folder of its own: a linked PC's agent whose files
    // are still on their way, or a company's agent on an employee's PC (no file goes there), lacks nothing here.
    const own = () => state.text !== undefined || this.store.knownManifest(agentId) !== undefined;
    this.store.setNotice(agentId, read.kind !== 'missing' ? read.problem : own() ? 'missing' : undefined);
    return state.text ?? '';
  }

  /** OrgService hook in an edit's transaction, after its row: SYSTEM.md gets the new text. Throws (the row rolls back) when it cannot be written. */
  write(agentId: string, text: string): void {
    if (!isCoreFolderName(agentId)) throw new WorkforceError('conflict', 'This agent has no agent folder, so it cannot have instructions.');
    const wanted = canonical(text);
    const read = this.store.safeCheck(agentId);
    if (read.kind === 'ok' && read.text === wanted) return;
    if (read.kind === 'problem') this.store.keepRejected(agentId);
    try {
      this.store.write(agentId, systemText(text));
    } catch (error) {
      this.deps.log.warn('SYSTEM.md not written', { agentId, error: String(error) });
      this.store.setNotice(agentId, 'unwritable');
      throw new WorkforceError('unavailable', 'The instructions could not be saved: SYSTEM.md in the agent folder cannot be written.');
    }
    this.store.state(agentId).text = wanted;
    this.store.setNotice(agentId, undefined);
    this.deps.bus.emit('agentCore.changed', { agentId });
  }

  /** Whether SYSTEM.md is in use: on disk and readable (false: removed, a linked PC's still on its way, or a problem file). */
  inUse(agentId: string): boolean {
    return isCoreFolderName(agentId) && this.store.safeCheck(agentId).kind === 'ok';
  }

  /** OrgService hook before a hire: the same home validation as for an existing agent. */
  resolveHome(value: string): string | undefined { return this.homes.resolve(value); }

  /** OrgService hook after a hire: the new agent's folder with its first SYSTEM.md (a failure is a notice; the text stays in use while the app runs). */
  created(agent: Agent, instructions: string, home?: string): void {
    if (!isCoreFolderName(agent.id)) return;
    this.store.state(agent.id).text = canonical(instructions);
    this.store.writeFolder(agent, systemText(instructions), home);
  }

  /** The agent's enabled Main Skills (its prompt section, skills.list). */
  mainSkills(agent: Agent): SkillInfo[] {
    try { return this.deps.skills()?.mainFor(agent) ?? []; } catch { return []; }
  }

  /** agents.core: the folder as it is now; `withFolder` (the folder and the skill paths) only for the person on the PC. */
  info(agentId: string, withFolder: boolean): AgentCoreInfo {
    this.deps.org().require(agentId);
    this.ensureWatching();
    this.read(agentId);
    const state = this.store.state(agentId);
    const notice = state.notice ? { notice: { ...state.notice } } : {};
    if (!isCoreFolderName(agentId)) return { agentId, inUse: false, ...notice, mainSkills: [] };
    const library = this.deps.skills();
    library?.invalidate?.();
    const mainSkills = (library?.list(agentId) ?? []).filter((info) => info.main === true && info.ownerAgentId === agentId)
      .map((info) => (withFolder ? info : { ...info, path: '' }));
    const skillProblems = mainSkillProblems(mainSkillsDir(this.deps.dataDir, agentId), agentId, library);
    const home = this.homes.state(agentId);
    return {
      agentId,
      ...(withFolder ? { folder: agentFolder(this.deps.dataDir, agentId) } : {}),
      ...(home ? { home: withFolder ? home : { ...home, path: '' } } : {}),
      inUse: this.inUse(agentId),
      ...notice,
      mainSkills,
      ...(skillProblems.length ? { skillProblems } : {}),
    };
  }

  folder(agentId: string): string {
    return agentFolder(this.deps.dataDir, agentId);
  }

  /** B-044: sets (a folder home.ts accepts; relative = inside the workspace) or clears ('' / undefined) the home project in agent.json. */
  setHome(agentId: string, value: string | undefined): AgentHome | undefined {
    const agent = this.deps.org().require(agentId);
    if (!this.deps.paths || !isCoreFolderName(agentId)) throw new WorkforceError('conflict', 'This agent has no agent folder, so it cannot have a home project.');
    const dir = value === undefined ? undefined : this.resolveHome(value);
    if (dir !== undefined && agent.archivedAt !== undefined) throw new WorkforceError('conflict', 'Restore this agent first.', { details: { id: agentId } });
    if (dir === this.homes.stored(agentId)) return this.homes.state(agentId);
    try { this.store.writeManifest(agent, { home: dir }); } catch (error) {
      this.deps.log.warn('agent.json not written', { agentId, error: String(error) });
      throw new WorkforceError('unavailable', 'The home project could not be saved: agent.json in the agent folder cannot be written.');
    }
    this.homes.forget(agentId);
    this.deps.bus.emit('agentCore.changed', { agentId });
    return this.homes.state(agentId);
  }

  // ---------------------------------------------------------------- internals

  /** A watcher an error stopped is armed again on the next use (RootWatcher.ensure: at most every REARM_MS, then every folder is checked once, debounced). */
  private ensureWatching(): void {
    if (this.offWatch) this.deps.root?.ensure();
  }

  /** Upgrade, once: HUMAN.md goes to the end of SYSTEM.md and is renamed HUMAN.md.migrated; it stays as it is while that cannot be done. */
  private foldHuman(agentId: string): void {
    if (!isCoreFolderName(agentId)) return;
    const file = path.join(agentFolder(this.deps.dataDir, agentId), 'HUMAN.md');
    const system = this.store.safeCheck(agentId);
    if (system.kind !== 'ok' || !existsSync(file)) return;
    try {
      const own = canonical(readFileSync(file, 'utf8')).trim();
      if (own && !system.text.includes(own)) { // there already: a linked PC moved it first
        const next = [canonical(system.text), `## From the person (was HUMAN.md)\n\n${own}`].filter(Boolean).join('\n\n');
        if (next.length > MAX_SYSTEM_MD) throw new Error('SYSTEM.md would be too long');
        this.write(agentId, next);
      }
      renameSync(file, `${file}.migrated`);
    } catch (error) {
      this.deps.log.warn('HUMAN.md not moved into SYSTEM.md', { agentId, error: String(error) });
    }
  }

  /**
   * An agent's SYSTEM.md was removed while the app holds its text: written again (with agent.json), so deleting the file –
   * here, or on a linked PC whose removal the file sync brought – never drops the instructions.
   */
  private putBack(agentId: string): void {
    const text = this.store.state(agentId).text;
    if (text === undefined || this.store.safeCheck(agentId).kind !== 'missing') return;
    const agent = this.deps.org().get(agentId);
    if (agent && this.store.writeFolder(agent, systemText(text))) this.deps.log.info('SYSTEM.md was removed and is written again', { agentId });
  }

  private changed(agentId: string, change: CoreChange): void {
    const ids = agentId === '*' ? this.deps.org().list({ includeArchived: true }).map((agent) => agent.id) : [agentId];
    for (const id of ids) {
      if (change.system || change.all) {
        this.putBack(id);
        this.read(id); // its notice as the file is now
        this.deps.bus.emit('agentCore.changed', { agentId: id }); // SYSTEM.md edited on disk: the page and the standard follow
      }
      if ((change.manifest || change.all) && isCoreFolderName(id) && this.homes.reread(id)) this.deps.bus.emit('agentCore.changed', { agentId: id });
      if (!(change.skills || change.all) || !isCoreFolderName(id)) continue;
      const sig = mainSkillsSignature(this.deps.dataDir, id);
      const state = this.store.state(id);
      if (sig === state.skillsSig) continue;
      state.skillsSig = sig;
      this.deps.skills()?.invalidate?.(); // listeners that reload at once must see the change
      this.deps.bus.emit('skills.changed', {});
      this.deps.bus.emit('agentCore.changed', { agentId: id });
    }
  }
}

// Live pick-up of edits in <data>/agents (wave 3; B-044: moved onto the data folder watcher). The agent core
// is the owner of the 'agents' entry of the RootWatcher (runtime/root/watcher.ts: one fs.watch on
// <data>, debounced per path, the app's own writes and temporary files dropped, armed again after an error).
// This file only turns what the watcher hands over into the agent and the part of its folder that changed:
// SYSTEM.md, its Main Skills, agent.json (B-044: its `home` – agent-core/home.ts), or the folder itself; an
// unknown change (no file name, armed again, agents/ itself created or removed) hands over every agent ('*').
// Owns: the path split and the registration. Never: reads files (service.ts does), timers or a watch of its own.
/** What changed in one agent folder. `all`: the folder itself (created, removed, renamed); `manifest`: agent.json. */
export interface CoreChange { system: boolean; skills: boolean; all: boolean; manifest?: true }

const ALL: CoreChange = { system: true, skills: true, all: true };

/** The agent and the part of its folder an event names (path relative to agents/, either separator). */
export function classify(rel: string): { agentId: string; change: CoreChange } | undefined {
  const parts = rel.split(/[\\/]/).filter(Boolean);
  const [agentId, second] = parts;
  if (!agentId || !isCoreFolderName(agentId)) return undefined;
  if (parts[parts.length - 1]?.endsWith('.tmp')) return undefined; // an atomic write in progress
  if (parts.length === 1) return { agentId, change: ALL };
  if (second === SYSTEM_FILE) return { agentId, change: { system: true, skills: false, all: false } };
  if (second === MAIN_SKILLS_DIR) return { agentId, change: { system: false, skills: true, all: false } };
  if (second === CORE_MANIFEST && parts.length === 2) return { agentId, change: { system: false, skills: false, all: false, manifest: true } }; // its home (the label is the app's)
  return undefined; // SYSTEM.rejected.md or other files
}

/** Registers the agent core as the owner of <data>/agents; returns the unregister function. */
export function watchCoreFolders(root: Pick<RootWatcher, 'register'>, onChange: (agentId: string, change: CoreChange) => void): () => void {
  return root.register(ROOT_AGENTS, (event) => {
    if (!event.parts?.length) { onChange('*', ALL); return; }
    const hit = classify(event.parts.join('/'));
    if (hit) onChange(hit.agentId, hit.change);
  });
}
