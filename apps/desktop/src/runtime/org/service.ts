// OrgService: agents and the chain of command (the human is CEO; agents report to a manager agent or directly to the
// human), plus the space methods (delegated to org/spaces.ts).
// Owns: agent CRUD (hiring: org/hire.ts; an edit's checks: org/patch.ts), archive – with an optional successor that
// takes over the archived agent's role, mode, place (manager, space, team), its reports and (tasks/owners.ts) its open
// tasks; an agent may archive itself; at least one agent stays – and restore (O6: back under the old manager while
// active, else the person – org/restore.ts), the seed Manager, org tree, management rights, the person's pause, and the
// avatar image file ids agents use (references for blob clean-up – org/avatar-files.ts). F14: the list with archived
// agents leaves out those that never ran and are in no chat and no task (store/agents.ts listWithArchived).
// An agent's instructions are its SYSTEM.md (agent-core/service.ts, setCoreFiles) and nothing else: instructions() reads
// the file, an edit that brings them writes it right after the row, in one transaction (Einfach-Runde 2 point 1: a
// refused save never changes the file, a refused write takes the row back), and a hire gets its folder with its first
// text. Without the agent core (tests) the text is kept while the org runs.
// Emits 'agent.upserted', 'agent.removed' ('space.upserted' via spaces.ts). Whether an agent works is no part of it: an
// agent works while it has a running run (agents/dispatch-live.ts, chat/live.ts) – its stored status is only the pause.
// identity-sync P9 (30.11.2026): a move or a new home onto a communication-only device is refused, and no agent is made on
// one – it would run there (devices/comm-only.ts placeRefusal). A user's home without a company holds no agent either.
// A hire's folder, its event and what follows it wait for the row to be kept: a first start is taken back as a whole.
// Never: runs agents, or gives the seed Manager a space – it spans all areas; spaces appear when the first agent of an
// area is hired.

import type { Bus } from '../bus.ts';
import type { Clock, OrgService } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { MAX_SYSTEM_MD } from '../../shared/model/agent-core.ts';
import type { Agent, AgentPatch, AgentTemplate, OrgNode, Space } from '../../shared/model/org.ts';
import { isHumanActor, isPersonId } from '../../shared/model/people.ts';
import { AgentRepo } from '../store/agents.ts';
import { avatarFiles } from './avatar-files.ts';
import { hiredAgent, type CreateInput } from './hire.ts';
import { withoutOldStandard, type StandardKind } from './standard.ts';
import { patchedAgent } from './patch.ts';
import { restoredAgent } from './restore.ts';
import { loadTemplates } from './templates.ts';
import { Spaces } from './spaces.ts';
import { buildTree } from './tree.ts';
import { cleanText } from './validate.ts';
import { activePerson, personManagerId } from '../people/repo.ts';
import { reportsUpTo } from '../people/manager.ts';
import { giveUser, syncedId } from '../numbers/index.ts';
import { agentsCome } from '../devices/agents-come.ts';
import { inHome } from '../onboarding/user-home.ts';
import { commOnlyHere, placeRefusal } from '../devices/comm-only.ts';

export interface OrgDeps {
  db: Db;
  bus: Bus;
  clock: Clock;
  templatesDir: string; // <resources>/agents
  /** The SYSTEM.md a hire of `kind` starts with, filled in (org/me.ts). */
  systemMd?: (facts: { name: string; role: string; job: string }, kind: StandardKind) => string | undefined;
  /** `text`, a SYSTEM.md, after its agent's new name or role (org/me.ts renamedMe): only a name line the app wrote changes. */
  renamed?: (text: string, before: Agent, after: Agent) => string;
  /** The person's company name (settings.json profile.company) – the company space's name; absent: "Company". */
  companyName?: () => string | undefined;
  /** 3.4.24: a new agent was saved (a hire: first setup, agents.create, duplicate) – it gets its own face task (org/own-face.ts). */
  hired?: (agent: Agent) => void;
}

const MAX_AGENTS = 300;

/** Who changes an agent ('human' or an agent id, its run and reason) – callers pass it; nothing records it any more. */
export interface ChangeBy {
  by: string;
  runId?: string;
  reason?: string;
  /** Part of a hire (copying skills, model, avatar after create), not an edit. */
  hire?: boolean;
}

/** archive(): `successorId` – the agent that takes over the archived one's role, place, reports and open tasks. */
export interface ArchiveOptions extends Partial<ChangeBy> {
  successorId?: string;
}

declare module '../contracts.ts' {
  interface OrgService {
    update(id: string, patch: AgentPatch, by?: ChangeBy): Agent;
    archive(id: string, options?: ArchiveOptions): void;
    restore(id: string, by?: ChangeBy): Agent;
  }
}

/** The agent core folder (agent-core/service.ts) as the org sees it: SYSTEM.md, the agent's instructions. */
export interface CoreFiles {
  /** SYSTEM.md's text now ('' without one). */
  read(agentId: string): string;
  /** Writes SYSTEM.md in the edit's transaction, right after its row; throws to roll the row back (it cannot be written). */
  write(agentId: string, text: string): void;
  /** Validates the requested project folder before a hire writes anything. */
  resolveHome(value: string): string | undefined;
  /** After a hire was saved: its folder with its first SYSTEM.md (never throws). */
  created(agent: Agent, instructions: string, home?: string): void;
}

export class Org implements OrgService {
  private readonly deps: OrgDeps;
  private readonly agents: AgentRepo;
  private readonly spaceBook: Spaces;
  private templateCache: AgentTemplate[] | undefined;
  private coreFiles: CoreFiles | undefined;
  /** The instructions while there is no agent core (tests). */
  private readonly texts = new Map<string, string>();

  constructor(deps: OrgDeps) {
    this.deps = deps;
    this.agents = new AgentRepo(deps.db);
    this.spaceBook = new Spaces(deps);
  }

  /** SYSTEM.md is the agents' instructions (compose/agent-core.ts). */
  setCoreFiles(files: CoreFiles | undefined): void {
    this.coreFiles = files;
  }

  // ---------------------------------------------------------------- spaces (org/spaces.ts)

  spaces(includeArchived = false): Space[] {
    return this.spaceBook.list(includeArchived);
  }

  saveSpace(input: Partial<Space> & { name: string }): Space {
    return this.spaceBook.save(input);
  }

  archiveSpace(id: string): void {
    this.spaceBook.archive(id);
  }

  // ---------------------------------------------------------------- agents

  /**
   * `includeArchived`: with the archived agents that left a trace (F14: a seed Manager retired at link-up is no "Archived" row);
   * `untouched` (06.12.2026, the agents.list tool): every archived row, those too – their folders stay, so an agent can tell them.
   */
  list(options: { includeArchived?: boolean; untouched?: boolean } = {}): Agent[] {
    if (!options.includeArchived) return this.agents.list();
    return options.untouched ? this.agents.list(true) : this.agents.listWithArchived();
  }

  get(id: string): Agent | undefined {
    return this.agents.get(id);
  }

  require(id: string): Agent {
    const agent = this.agents.get(id);
    if (!agent) throw new WorkforceError('not_found', 'This agent no longer exists.', { details: { id } });
    return agent;
  }

  instructions(id: string): string {
    return this.coreFiles ? this.coreFiles.read(id) : this.texts.get(id) ?? '';
  }

  templates(): AgentTemplate[] {
    this.templateCache ??= loadTemplates(this.deps.templatesDir);
    return this.templateCache.map((template) => structuredClone(template));
  }

  template(key: string): AgentTemplate | undefined {
    return this.templates().find((template) => template.key === key);
  }

  create(input: CreateInput): Agent {
    if (inHome(this.deps.db)) throw new WorkforceError('conflict', 'Set up a company first. Agents belong to a company.');
    if (input.home !== undefined && !this.coreFiles) throw new WorkforceError('unavailable', 'Home projects are not available in this runtime.');
    const home = input.home === undefined ? undefined : this.coreFiles?.resolveHome(input.home);
    const { agent, instructions } = hiredAgent(input, {
      template: (key) => this.template(key),
      checkRoom: () => this.checkRoom(),
      requireActive: (agentId) => this.requireActive(agentId),
      nameTaken: (name) => this.nameTaken(name),
      uniqueName: (base) => this.uniqueName(base),
      space: (spaceId) => this.spaceBook.get(spaceId),
      spaceForKind: (kind, near) => this.spaceBook.forKind(kind, near),
      now: () => this.deps.clock.now(),
      newId: () => syncedId(this.deps.db, 'ag', this.deps.clock.now(), input.createdBy), // identity-sync P4: a new agent's id is a stamp
      systemMd: (facts, kind) => this.deps.systemMd?.(facts, kind),
    });
    const refused = placeRefusal(this.deps.db, undefined, agent); // identity-sync P9: it would run on this device
    if (refused) throw new WorkforceError('conflict', refused);
    this.deps.db.tx(() => {
      this.agents.save(agent);
      giveUser(this.deps.db, agent.id, 'ai', agent.createdAt); // and the agent is a user with the next free number
    });
    const saved = this.require(agent.id);
    this.deps.db.afterCommit(() => {
      if (this.coreFiles) this.coreFiles.created(saved, instructions, home); else this.texts.set(saved.id, instructions);
      this.deps.bus.emit('agent.upserted', saved);
      try { this.deps.hired?.(saved); } catch { /* a face task that fails never undoes a hire (own-face.ts logs it) */ }
    });
    return saved;
  }

  update(id: string, patch: AgentPatch, _by?: ChangeBy): Agent {
    return this.edit(this.require(id), patch);
  }

  /**
   * Archives an agent (itself too). Its reports move to the successor when one is named (else up to its manager or
   * the person); the successor takes the archived agent's role, mode, manager, space and team, and the archived row
   * points at it as its manager, so its open tasks move there (tasks/owners.ts handOver). At least one agent stays.
   */
  archive(id: string, options: ArchiveOptions = {}): void {
    const agent = this.require(id);
    if (agent.archivedAt) return;
    if (this.agents.list().length <= 1) throw new WorkforceError('conflict', 'Keep at least one agent.');
    const successor = options.successorId ? this.requireActive(options.successorId) : undefined;
    if (successor?.id === id) throw new WorkforceError('bad_request', 'The successor must be another agent.');
    const now = this.deps.clock.now();
    const moved = this.agents.reports(id).filter((report) => report.id !== successor?.id);
    const archived: Agent = { ...agent, ...(successor ? { managerId: successor.id } : {}), archivedAt: now, status: 'idle', updatedAt: now };
    // A successor from above (one of its managers) only takes the reports and the work; anyone else steps into its place.
    const above = successor !== undefined && this.managers(id).some((boss) => boss.id === successor.id);
    this.deps.db.tx(() => {
      if (successor && !above) {
        const { managerId, spaceId, team } = agent;
        this.agents.save({ ...successor, role: agent.role, mode: agent.mode, managerId, spaceId, team, updatedAt: now });
      }
      // Reports move to the successor, else up to the archived agent's manager (or the human) – never orphaned.
      for (const report of moved) this.agents.save({ ...report, managerId: successor?.id ?? agent.managerId, updatedAt: now });
      this.agents.save(archived);
    });
    for (const report of moved) this.deps.bus.emit('agent.upserted', this.require(report.id));
    if (successor) this.deps.bus.emit('agent.upserted', this.require(successor.id));
    this.deps.bus.emit('agent.upserted', this.require(id));
    // The task service listens: open tasks move to the successor / the manager chain (tasks/owners.ts).
    this.deps.bus.emit('agent.removed', { id });
  }

  /**
   * Brings an archived agent back (idempotent for an active one): under its old manager while that
   * one is active, else under the person; its space while active or private; its name unless another active
   * agent has it now (then "Name 2"). Its former reports stay where they are.
   */
  restore(id: string, _by?: ChangeBy): Agent {
    const agent = this.require(id);
    if (!agent.archivedAt) return agent;
    this.checkRoom();
    const manager = agent.managerId ? this.agents.get(agent.managerId) : undefined;
    const space = agent.spaceId ? this.spaceBook.get(agent.spaceId) : undefined;
    const name = this.nameTaken(agent.name, id) ? this.uniqueName(agent.name) : agent.name;
    const next = restoredAgent(agent, { manager, space, name, now: this.deps.clock.now() });
    // A person of the organisation may manage an agent too: kept while they are active and no cycle arises (the rules of an edit).
    if (agent.managerId && isPersonId(agent.managerId)) {
      try { this.checkManager(id, agent.managerId); next.managerId = agent.managerId; } catch (error) { if (!(error instanceof WorkforceError)) throw error; }
    }
    this.agents.save(next);
    const saved = this.require(id);
    this.deps.bus.emit('agent.upserted', saved);
    return saved;
  }

  /** File ids of image avatars (archived agents too: they can be restored) – references for blob clean-up. */
  avatarFileIds(): string[] {
    return avatarFiles(this.agents.list(true));
  }

  /**
   * First run: exactly one agent, the person's personal manager (B-078 D15: their right hand and head of staff). It
   * spans all areas, so no space. "Manager" is its name until it picks a human first name itself (B-047 D9,
   * resources/agents/manager.md; agents.update).
   */
  ensureSeed(): Agent | undefined {
    if (this.agents.count() > 0 || commOnlyHere(this.deps.db) || agentsCome(this.deps.db)) return undefined; // P9: no agent is made where none runs
    const template = this.template('manager');
    return this.create({
      template: template ? 'manager' : undefined,
      name: 'Manager',
      role: 'Personal manager',
      mode: template ? undefined : 'manager',
      createdBy: HUMAN_ID,
    });
  }

  tree(): OrgNode[] {
    return buildTree(this.agents.list());
  }

  managers(id: string): Agent[] {
    const chain: Agent[] = [];
    const seen = new Set([id]);
    let current = this.agents.get(id);
    while (current?.managerId && !seen.has(current.managerId)) {
      seen.add(current.managerId);
      const boss = this.agents.get(current.managerId);
      if (!boss || boss.archivedAt) break;
      chain.push(boss);
      current = boss;
    }
    return chain;
  }

  /** Human manages everyone; an agent manages its direct and indirect reports (not itself). */
  canManage(viewerId: string, targetId: string): boolean {
    const target = this.agents.get(targetId);
    if (!target) return false;
    if (viewerId === HUMAN_ID) return true;
    if (viewerId === targetId) return false;
    return this.managers(targetId).some((boss) => boss.id === viewerId);
  }

  /** The person's Stop of these agents, or its end (agents/team-stop.ts). No profile change: updated_at stays. */
  mark(ids: readonly string[], at: { stoppedAt?: number; goesOnAt?: number }): void {
    this.deps.db.tx(() => { for (const id of ids) this.agents.mark(id, at); });
    for (const id of ids) this.deps.bus.emit('agent.upserted', this.require(id));
  }

  // ---------------------------------------------------------------- helpers

  /** Validates and saves an edit (org/patch.ts); its instructions go to SYSTEM.md right after the row (one transaction). */
  private edit(agent: Agent, patch: AgentPatch): Agent {
    const id = agent.id;
    const { instructions, ...fields } = patch;
    const next = patchedAgent(agent, fields, {
      nameTaken: (name) => this.nameTaken(name, id),
      spaceExists: (spaceId) => this.spaceBook.get(spaceId) !== undefined,
      checkManager: (managerId) => this.checkManager(id, managerId),
    });
    // 3.4.24: updated_at means "the profile last changed". A lease-only patch (a move, homes) is no profile change and keeps it,
    // so the sync never lets such a write win a profile (devices/sync/tables.ts). Monotonic per row, like sync/local.ts: a slow clock cannot go back.
    const leaseOnly = Object.keys(patch).every((key) => key === 'deviceId' || key === 'homes');
    next.updatedAt = leaseOnly ? agent.updatedAt : Math.max(this.deps.clock.now(), agent.updatedAt + 1);
    const refused = placeRefusal(this.deps.db, agent, next); // identity-sync P9: never onto a communication-only device
    if (refused) throw new WorkforceError('conflict', refused);
    let text: string | undefined; // the new SYSTEM.md, checked before anything is written
    if (Object.hasOwn(patch, 'instructions')) {
      const given = cleanText(instructions ?? '', 'instructions', MAX_SYSTEM_MD);
      text = withoutOldStandard(given); // the next write drops the comment older files carry (org/standard.ts)
      // A text of nothing but that comment is no text: it is not written, or it would be the newer file on a linked PC.
      if (text.trim() === '' && given.trim() !== '') text = undefined;
    }
    if (this.deps.renamed && (next.name !== agent.name || next.role !== agent.role)) { // "# Me" names them once
      const now = text ?? this.instructions(id);
      const named = this.deps.renamed(now, agent, next);
      if (named !== now) text = named;
    }
    // Einfach-Runde 2 point 1: the row first, then SYSTEM.md, in one transaction – a refused save (a foreign key) leaves the
    // file untouched, a refused write takes the row back. SYSTEM.md written first and the save failing after it left a
    // changed file that travelled to the linked PC and back, again and again (1,158 warnings in one company).
    this.deps.db.tx(() => {
      this.agents.save(next);
      if (text === undefined) return;
      if (this.coreFiles) this.coreFiles.write(id, text); else this.texts.set(id, text);
    });
    const saved = this.require(id);
    this.deps.bus.emit('agent.upserted', saved);
    return saved;
  }

  /** Throws unless `managerId` may manage agent `id` (an edit and a restore). */
  private checkManager(id: string, managerId: string): void {
    // F-52: a person of the organisation may manage an agent (one org chart; runtime/people) – any person form
    // (isHumanActor): the owner and, on an employee's PC, their CEO ('owner') are always there.
    if (isPersonId(managerId)) {
      if (!activePerson(this.deps.db, managerId)) throw new WorkforceError('not_found', 'This person is no longer in the organisation.');
    } else if (!isHumanActor(managerId)) {
      this.requireActive(managerId);
    }
    // No cycles: the new manager must not be the agent itself or one of its reports – across people and agents.
    const managerOf = (node: string) => (isHumanActor(node) ? personManagerId(this.deps.db, node) : this.agents.get(node)?.managerId);
    if (managerId === id || this.managers(managerId).some((boss) => boss.id === id) || reportsUpTo(managerOf, managerId, id)) {
      throw new WorkforceError('bad_request', 'An agent cannot report to itself or to one of its reports.');
    }
  }

  private checkRoom(): void {
    if (this.agents.list().length >= MAX_AGENTS) throw new WorkforceError('conflict', `An organization can have at most ${MAX_AGENTS} active agents.`);
  }

  private requireActive(id: string): Agent {
    const agent = this.require(id);
    if (agent.archivedAt) throw new WorkforceError('conflict', 'This agent is archived.', { details: { id } });
    return agent;
  }

  private nameTaken(name: string, exceptId?: string): boolean {
    const lower = name.toLocaleLowerCase();
    return this.agents.list().some((agent) => agent.id !== exceptId && agent.name.toLocaleLowerCase() === lower);
  }

  private uniqueName(base: string): string {
    for (let index = 2; index < 1000; index++) {
      const suffix = ` ${index}`;
      let head = base.slice(0, Math.max(1, 80 - suffix.length)); // room for the suffix inside cleanName's 80 (UTF-16 units)
      if (/[\ud800-\udbff]$/.test(head)) head = head.slice(0, -1); // never half a surrogate pair
      const candidate = `${head.trimEnd()}${suffix}`;
      if (!this.nameTaken(candidate)) return candidate;
    }
    throw new WorkforceError('conflict', 'Choose a different agent name.');
  }
}
