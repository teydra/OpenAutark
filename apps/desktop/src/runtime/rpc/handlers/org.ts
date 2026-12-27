// RPC handlers: spaces, agents (list/get/templates/hire/update/archive/restore), live
// activity, run audit (runs, items) and cancelling a run. agents.update also checks that an image
// avatar is a stored image and that 'Works on' names this PC (stored as none) or a linked PC (O6) – Umzug 21.11.2026:
// not one of my PCs that cannot be reached now (the agent's record could not go; agents/move.ts moveRefused, as the tool).
// Owns: param checks and scope rules for these methods. Never: business logic – it delegates
// to the org service, the dispatcher and the run journal. Agents hired here are createdBy 'human'.
// Every method here is the owner's phones' too (`who` 'device'), runs.items included (the "Worked … · N steps" line under
// an answer, C5). Point 22 (one handler per method, rpc/actor.ts): spaces.list, agents.list and agents.activity answer a
// person of the organisation what they see; F13 a CEO calls agents.templates / instructions / create / update / archive /
// restore too – acting as herself, ids in her view, never the setup, place or SYSTEM.md of the owner's own agents.
// agents.archive takes an optional successorId (org/service.ts: the successor takes over role, place, reports, tasks).
// B-057: agents.runs lists the agent's own turns only (its splits' runs are under their groups, splits.list).
// agents.log (shared/api/methods-log.ts): the agent's activity log – its turns, oldest first, with every journaled item
// (runs/log.ts); 'manage' like agents.runs, since it shows every run of the agent, whichever chat or task it worked for.
// Wave 3: agents.update `base.instructions` = the text an editor started from; instructions changed meanwhile
// (SYSTEM.md edited on disk, another edit) refuse the edit as a conflict (root/text-doc.ts staleBase). agents.instructions
// reads them (SYSTEM.md; no agent list or event carries them).
// Feedback F10/F21 (16.11.2026): agents.activity lists the runs of the person's other PCs too (deviceId set), and
// runs.cancel of a run this PC does not have goes to the PC that runs it (devices/sync/live.ts cancelOn).
// Feedback 20.11.2026 (2F66178A, "Could not stop Martin · Run not found." while the bar showed him working): a turn is
// live (dispatcher.activity, the bar) from its start, but its run row is written only once the turn
// is prepared (agents/turn-prepare.ts) – a Stop in that window found no row. Now a Stop asks
// the dispatcher first; and the bar's Stop names the agent and the chat (agentId, chatId), so a bar a moment behind (that
// run over, the same agent's next one running, here or on another PC) stops what that chat's bar shows now – nothing
// of it running any more tells the bar again (stopShown).
// With two CEOs a turn that works only in the own chat of one is stopped by that one alone (own-events.ts mayStop), and a bar
// is asked for its chat too; a turn that also works for another chat, or for none, everybody stops.
// F13: hireInput, updateAgent and archiveAgent take who acts – the owner or a CEO person.
// openWorkOf lists who stopped with work open (idle/presence.ts) for the `open` list of agent.activity – agents.activity itself still answers the running runs
// only (its result type and every caller stay as they are).
// 24.12.2026: agents.follow tells one connection the running work as changes, while its page is seen (rpc/follow-runs.ts).

import { HOME_MAX_CHARS, MAX_SYSTEM_MD } from '../../../shared/model/agent-core.ts';
import type { Agent, AgentPatch, Space } from '../../../shared/model/org.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { id, input, notFound, onlyKeys, optBool, optId, optNum, optOneOf, optText, text, type Obj } from '../params.ts';
import { staleBase } from '../../root/text-doc.ts';
import { latestTurns, readAgentLog } from '../../runs/log.ts';
import { agentContext } from '../../context/context-ask.ts';
import { heardPrivateCall, openRunPlace } from '../../knowledge/acl.ts';
import { keptCallWork } from '../actor.ts';
import type { Run } from '../../../shared/model/runs.ts';
import type { Db } from '../../db/database.ts';
import { allActivity, chatLiveOf } from '../../chat/live.ts';
import { liveSyncOf } from '../../devices/sync/live.ts';
import { moveRefused } from '../../agents/move.ts'; // Umzug 21.11.2026
import '../../../shared/api/methods-log.ts'; // agents.log (module augmentation)
import type { HandlerContext, HandlerTable } from '../table.ts';
import { ownAgent } from '../../security/rpc-needs.ts';
import { actorOf, personOf, stillHere, type Actor } from '../actor.ts';
import { chatsOfRun, mayStop, withoutCallWords, withoutTheirs } from '../own-events.ts';
import { isHumanActor, isPersonId } from '../../../shared/model/people.ts';
import { maySeeSpace, ownersOwnAgent, visibleAgents } from '../../people/access.ts';
import { personActivity } from '../../people/events.ts';
import { viewAgent } from '../../people/perspective.ts';
import { presenceOf } from '../../idle/presence.ts';
import { giveOwnFaceTask } from '../../org/own-face.ts';
import type { OpenWork } from '../../../shared/api/events.ts';
import { voiceList } from '../../org/voices.ts';

const SPACE_KINDS = ['company', 'brand', 'private', 'custom'] as const;
/** Fields the human may change through agents.update (identity, org place, model policy, the pause switch). */
const AGENT_PATCH = ['name', 'role', 'avatar', 'instructions', 'mode', 'skills', 'modelPolicy', 'managerId', 'spaceId', 'team', 'deviceId', 'voice', 'look', 'status'] as const;
/** The only statuses from outside: Pause and Resume. 'working', 'waiting' and 'error' are the runtime's own. */
const STATUS_FROM_OUTSIDE = ['paused', 'idle'] as const;

/** Another agent's turn from a place private to others, for an agent's own session: the rule of the agents.log tool. A page
 *  or a plugin's code reads no turn of an agent that heard a private call either. */
function privateTo(db: Db, who: Actor): (run: Run) => boolean {
  const reader = who.agent;
  const open = reader === undefined ? undefined : openRunPlace(db, reader);
  return (run) => keptCallWork(db, who, run.agentId)
    || (!!open && run.agentId !== reader && !open(run.conversationId ?? null, run.taskId ?? null, run.splitId ?? null));
}

export function register(table: HandlerTable): void {
  // ---------------------------------------------------------------- spaces
  table.add('spaces.list', { agent: 'open', person: 'member', params: { type: 'object', properties: {} } }, (_params, ctx) => {
    const person = personOf(ctx);
    const spaces = ctx.services.org.spaces();
    return person ? spaces.filter((space) => maySeeSpace(person, space.id)) : spaces;
  });
  table.add('spaces.save', { agent: 'team', params: {
    type: 'object',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      name: { type: ['string', 'null'], maxLength: 80 },
      kind: { type: 'string', enum: ['company', 'brand', 'private', 'custom', null] },
      color: { type: ['string', 'null'], maxLength: 40 },
      sort: { type: ['integer', 'null'], minimum: -1000000, maximum: 1000000 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const space: Partial<Space> & { name: string } = { name: text(o, 'name', { max: 80 }) };
    const spaceId = optId(o, 'id');
    if (spaceId) space.id = spaceId;
    const kind = optOneOf(o, 'kind', SPACE_KINDS);
    if (kind) space.kind = kind;
    if (o.color === null) space.color = null as unknown as undefined; // null clears the color (org service)
    else if (o.color !== undefined) space.color = text(o, 'color', { max: 40 });
    const sort = optNum(o, 'sort', { min: -1_000_000, max: 1_000_000 });
    if (sort !== undefined) space.sort = sort;
    return ctx.services.org.saveSpace(space);
  });

  // ---------------------------------------------------------------- agents
  table.add('agents.list', { agent: 'open', person: 'member', params: { type: 'object', properties: { includeArchived: { type: ['boolean', 'null'] } } } }, (params, ctx) => {
    const person = personOf(ctx);
    const agents = ctx.services.org.list({ includeArchived: optBool(input(params), 'includeArchived') ?? false });
    if (!person) return agents;
    const sees = visibleAgents(ctx.services.db, person); // their spaces' agents, those of their chats, their manager and reports
    return agents.filter((agent) => sees({ ...agent, archivedAt: undefined })).map((agent) => viewAgent(person.id, agent, person.role === 'ceo'));
  });
  table.add('agents.get', { agent: 'open', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => ctx.services.org.require(id(input(params))));
  table.add('agents.instructions', { agent: 'setup', person: 'ceo', params: {
    type: 'object',
    description: 'The agent\'s instructions: its SYSTEM.md as it is now (\'\' without one) – the agent page reads them here, no list carries them.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => {
    const person = personOf(ctx);
    const agent = ctx.services.org.require(id(input(params)));
    return { text: person && ownersOwnAgent(ctx.services.org, person.id, agent) ? '' : ctx.services.org.instructions(agent.id) }; // F13: never the owner's own agents' SYSTEM.md
  });
  // Everything the model reads, the owner's chats with it included: the owner, and an agent in Trust AI mode.
  table.add('agents.context', { agent: 'person-secure', secure: true, params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 }, summary: { type: 'boolean' } } } }, async (params, ctx) => {
    const who = actorOf(ctx);
    const agentId = ctx.services.org.require(id(input(params))).id;
    const summary = optBool(input(params), 'summary');
    if (!summary && who.agent && who.agent !== agentId && heardPrivateCall(ctx.services.db, agentId)) {
      throw new WorkforceError('forbidden', 'This agent has been in a private phone call. Its full context is shown to the person only.');
    }
    return { parts: await agentContext(ctx.services, agentId, summary, who.others) };
  });
  // 3.4.24: the voices this company's calls can speak, each with who has it now (agents.update voice "auto" picks one).
  table.add('agents.voices', { agent: 'open', person: 'ceo', params: { type: 'object', properties: {} } }, (_params, ctx) => voiceList(ctx.services));
  table.add('agents.templates', { agent: 'open', person: 'ceo', params: { type: 'object', properties: {} } }, (_params, ctx) => { stillHere(ctx); return ctx.services.org.templates(); });
  // F13: a CEO's hire names an agent as manager (org/hire.ts); a person manager (in her view) is set right after it, the owner is the top.
  table.add('agents.create', { agent: 'team', person: 'ceo', params: {
    type: 'object',
    properties: {
      name: { type: ['string', 'null'] },
      template: { type: ['string', 'null'] },
      role: { type: ['string', 'null'] },
      managerId: { type: ['string', 'null'] },
      spaceId: { type: ['string', 'null'] },
      instructions: { type: ['string', 'null'] },
      mode: { type: ['string', 'null'] },
      home: { type: ['string', 'null'], maxLength: HOME_MAX_CHARS, description: 'Home project folder on this PC (local owner only).' },
    },
  } }, (params, ctx) => {
    const who = actorOf(ctx);
    const hire = hireInput(params, who.id);
    if (hire.home !== undefined && ctx.scope.kind !== 'owner') {
      throw new WorkforceError('forbidden', 'Choose the home folder in the app on this PC.');
    }
    if (!who.person) return ctx.services.org.create(hire);
    const managerId = hire.managerId === undefined ? undefined : who.real(hire.managerId);
    const agent = ctx.services.org.create({ ...hire, managerId: managerId && !isHumanActor(managerId) ? managerId : undefined });
    return seenBy(who, managerId && isPersonId(managerId) ? ctx.services.org.update(agent.id, { managerId }, { by: who.id }) : agent);
  });
  table.add('agents.update', { agent: ownAgent('setup'), person: 'ceo', params: { type: 'object', properties: { id: { type: ['string', 'null'] }, patch: {}, base: { type: ['object', 'null'] } } } }, (params, ctx) => {
    const who = actorOf(ctx);
    const o = input(params);
    return seenBy(who, updateAgent(who.person ? ceoPatch(ctx, who, o) : o, ctx, who.id));
  });
  // 3.4.24 "Make a new portrait": the same maker as the agent's own first face task (org/own-face.ts), under a fresh key, starting now.
  table.add('agents.newPortrait', { agent: ownAgent('setup'), person: 'ceo', params: { type: 'object', properties: { id: { type: ['string', 'null'] } } } }, (params, ctx) => {
    const who = actorOf(ctx);
    const o = input(params);
    onlyKeys(o, ['id']);
    const agent = ctx.services.org.require(who.real(id(o)));
    if (who.person && ownersOwnAgent(ctx.services.org, who.id, agent)) throw new WorkforceError('forbidden', 'This agent works for the owner personally – its look stays as he set it.', { details: { agentId: agent.id } });
    const taskId = giveOwnFaceTask(ctx.services, agent, { again: ctx.services.clock.now() });
    if (!taskId) throw new WorkforceError('unavailable', `${agent.name} cannot make a portrait here: it is archived or works on another PC. Ask on that PC.`);
    return { taskId };
  });
  table.add('agents.archive', { agent: 'team', person: 'ceo', params: { type: 'object', properties: { id: { type: ['string', 'null'] } } } }, (params, ctx) => archiveAgent(params, ctx, actorOf(ctx).id));
  table.add('agents.restore', { agent: 'team', person: 'ceo', params: {
    type: 'object',
    description: 'brings an archived agent back (under its old manager while active, else the person).',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => { const who = actorOf(ctx); return seenBy(who, ctx.services.org.restore(id(input(params)), { by: who.id })); });
  table.add('agents.activity', { agent: 'open', person: 'member', params: { type: 'object', properties: {} } }, (_params, ctx) => {
    const who = actorOf(ctx);
    const all = allActivity(ctx.services.bus, ctx.services.dispatcher.activity()); // F10: with the runs of the person's other PCs
    return who.person ? personActivity(ctx.services, who.person.id, all) : withoutCallWords(ctx.services.db, who.agent ?? (who.code ? '' : undefined), withoutTheirs(all, who.others)); // status lines only in their chats (as the event)
  });
  table.add('agents.follow', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'This connection follows the running work: the whole list now, then activity.changed; {on: false} stops it, `keep` renews it.',
    properties: { on: { type: 'boolean' }, keep: { type: 'boolean' } },
    required: ['on'],
    additionalProperties: false,
  } }, (params, ctx) => {
    if (!ctx.follow) throw new WorkforceError('bad_request', 'agents.follow needs an open connection.');
    const answer = ctx.follow(params);
    ctx.replyNow?.(answer); // the list goes out before the first change to it
    return answer;
  });

  // ---------------------------------------------------------------- runs
  table.add('agents.runs', { agent: 'open', params: {
    type: 'object',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, limit: { type: ['integer', 'null'], minimum: 1, maximum: 200 } },
  } }, (params, ctx) => {
    const o = input(params);
    const agentId = id(o);
    ctx.services.org.require(agentId);
    const limit = optNum(o, 'limit', { min: 1, max: 200 }) ?? 50;
    // B-057: the agent's own turns – its splits' runs are listed under their groups (splits.list).
    const who = actorOf(ctx);
    const hidden = privateTo(ctx.services.db, who);
    if (who.theirs().length) return latestTurns(ctx.services.db, agentId, limit, { hides: (chat, run) => who.others(chat) || hidden(run) }).slice(0, limit); // left out before the limit counts
    const runs = ctx.services.runs.listTopLevel?.(agentId, limit) ?? ctx.services.runs.list(agentId, limit);
    return runs.filter((run) => !run.splitId && !hidden(run)); // a journal without listTopLevel
  });
  table.add('agents.log', { agent: 'open', params: {
    type: 'object',
    description: 'An agent\'s activity log: the latest turns (`before`: those that started earlier), oldest first, with their items.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, before: { type: ['integer', 'null'], minimum: 0 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const agentId = id(o);
    ctx.services.org.require(agentId);
    const before = optNum(o, 'before', { min: 0 });
    const who = actorOf(ctx);
    const hidden = privateTo(ctx.services.db, who);
    return readAgentLog(ctx.services.db, agentId, { hides: (chat, run) => who.others(chat) || hidden(run), ...(before === undefined ? {} : { before }) });
  });
  table.add('runs.items', { agent: 'open', params: { type: 'object', properties: { runId: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const runId = id(input(params), 'runId');
    const who = actorOf(ctx);
    const run = ctx.services.runs.get(runId);
    if (!run || privateTo(ctx.services.db, who)(run) || chatsOfRun(ctx.services, run).some((chat) => who.others(chat) && !who.access(chat))) notFound('Run', { runId });
    return ctx.services.runs.items(runId);
  });
  table.add('runs.cancel', { agent: 'open', params: {
    type: 'object',
    properties: {
      runId: { type: ['string', 'null'], maxLength: 128 },
      agentId: { type: ['string', 'null'], maxLength: 128 },
      chatId: { type: ['string', 'null'], maxLength: 128 },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const runId = id(o, 'runId');
    const agentId = optId(o, 'agentId');
    const chatId = optId(o, 'chatId');
    const who = actorOf(ctx);
    const missing = (): never => notFound('Run', { runId });
    if (chatId) mayStop(who, [chatId], missing);
    const shown = agentId && chatId ? { agentId, chatId } : undefined;
    mayStop(who, stoppedChats(ctx.services, runId, !!shown), missing);
    if (await stopShown(ctx.services, runId, shown)) return { ok: true };
    return notFound('Run', { runId });
  });
}

/**
 * The chats a Stop of this run reaches: those of the live turn, here or on another PC (known before its row is written), and
 * its row. The dispatcher has the latest turn; ChatLive adds the chats whose lines it took. When a bar is named and its
 * run is over only what that bar shows now is stopped.
 */
function stoppedChats(s: HandlerContext['services'], runId: string, bar: boolean): string[] {
  const turn = s.dispatcher.activity().find((entry) => entry.runId === runId && !entry.deviceId);
  const live = chatLiveOf(s.bus)?.all().find((entry) => entry.runId === runId);
  const row = s.runs.get(runId);
  if (bar && !turn && !live?.deviceId && row && row.status !== 'running' && row.status !== 'queued') return [];
  const active = turn ?? live;
  return [
    ...(active ? chatsOfRun(s, { conversationId: active.conversationId, splitId: active.split?.id }) : []),
    ...(turn?.chats ?? []), ...(live?.chats ?? []),
    ...(row ? chatsOfRun(s, row) : []),
  ];
}

type StopServices = Pick<HandlerContext['services'], 'runs' | 'dispatcher' | 'db' | 'bus'>;

/**
 * The Stop of a run (runs.cancel): stopped here, or by the PC whose live state names it (F21); `shown` (the live bar's
 * Stop: its agent and chat) – when that run is over or unknown, the agent's run that chat's bar shows now, here or on
 * its PC; when nothing of it runs any more, the bar hears so again and the Stop is done. False: no PC knows the run.
 */
export async function stopShown(services: StopServices, runId: string, shown?: { agentId: string; chatId: string }): Promise<boolean> {
  const here = await cancelRunHere(services, runId);
  if (here === 'stopped') return true;
  const sync = liveSyncOf(services);
  const live = chatLiveOf(services.bus);
  const targets: Array<{ runId: string; deviceId?: string }> = [];
  const peer = sync?.deviceOf(runId);
  if (peer) targets.push({ runId, deviceId: peer });
  if (shown) {
    for (const run of live?.of(shown.chatId) ?? []) {
      if (run.agentId === shown.agentId && !run.split && run.runId !== runId) targets.push({ runId: run.runId, ...(run.deviceId ? { deviceId: run.deviceId } : {}) });
    }
  }
  let refused = false;
  for (const target of targets) {
    if (!target.deviceId) {
      if (await cancelRunHere(services, target.runId) === 'stopped') return true; // its end leaves the bar with the dispatcher's next activity
      live?.drop(target.runId); // an entry this PC still held for a turn that is over
      continue;
    }
    if (!await sync?.cancelOn(target.deviceId, target.runId, shown)) { refused = true; continue; }
    live?.drop(target.runId); // stopped or over on its PC: it leaves the bars now, not with that PC's next state
    return true;
  }
  if (refused) throw new WorkforceError('unavailable', 'The PC that runs it did not stop it. Stop again in a moment.');
  if (!shown && here !== 'ended') return false;
  live?.drop(runId); // nothing of it runs any more: an entry still held for it goes, and a bar a moment behind hears so
  return true;
}

/** agents.create's params → the hire made by `createdBy`. */
function hireInput(params: unknown, createdBy: string): Parameters<HandlerContext['services']['org']['create']>[0] {
  const o = input(params);
  onlyKeys(o, ['name', 'template', 'role', 'managerId', 'spaceId', 'instructions', 'mode', 'home']);
  return {
    name: optText(o, 'name', { max: 80 }),
    template: optText(o, 'template', { max: 80 }),
    role: optText(o, 'role', { max: 80, allowEmpty: true }),
    managerId: optId(o, 'managerId'),
    spaceId: optId(o, 'spaceId'),
    instructions: optText(o, 'instructions', { max: MAX_SYSTEM_MD, allowEmpty: true, multiline: true }),
    mode: optText(o, 'mode', { max: 60 }),
    home: optText(o, 'home', { max: HOME_MAX_CHARS }),
    createdBy,
  };
}

/** agents.update by `by`: the patch's fields, an editor's stale text, the avatar image and 'Works on' (checkPlacement). */
export function updateAgent(params: unknown, ctx: HandlerContext, by: string): Agent {
  const o = input(params);
  onlyKeys(o, ['id', 'patch', 'base']);
  const agentId = id(o);
  const patch = input(o.patch);
  onlyKeys(patch, AGENT_PATCH, 'patch');
  const base = o.base === undefined ? undefined : input(o.base);
  if (base) onlyKeys(base, ['instructions'], 'base');
  const baseText = base ? optText(base, 'instructions', { max: MAX_SYSTEM_MD, allowEmpty: true, multiline: true }) : undefined;
  if (baseText !== undefined && typeof patch.instructions === 'string' && staleBase(ctx.services.org.instructions(ctx.services.org.require(agentId).id), baseText, patch.instructions)) {
    throw new WorkforceError('conflict', 'The instructions changed while you were editing (in SYSTEM.md or another edit). Load the new text and save again.');
  }
  checkPlacement(ctx, patch, agentId);
  checkPause(ctx, patch, agentId);
  // Values are validated by the org service (names, avatars, policies, cycles).
  return ctx.services.org.update(agentId, patch as AgentPatch, { by });
}

/** An agent's setup and place: the owner's own agents keep them as he set them (people/access.ts ownersOwnAgent). */
const OWNERS_SETUP = ['instructions', 'mode', 'skills', 'managerId', 'spaceId', 'deviceId'];

/** F13: an agent as the CEO who edits it sees it – whole, ids in her view; the owner's as stored. */
const seenBy = (who: Actor, agent: Agent): Agent => (who.person ? viewAgent(who.id, agent, true) : agent);

/** F13: a CEO's agents.update params – never the setup or place of the owner's own agents; a manager named in her view. */
function ceoPatch(ctx: HandlerContext, who: Actor, o: Obj): Obj {
  const patch = o.patch && typeof o.patch === 'object' && !Array.isArray(o.patch) ? { ...(o.patch as Obj) } : o.patch;
  if (patch && typeof patch === 'object' && OWNERS_SETUP.some((key) => key in (patch as Obj)) && ownersOwnAgent(ctx.services.org, who.id, ctx.services.org.require(id(o)))) {
    throw new WorkforceError('forbidden', 'This agent works for the owner personally – its instructions, mode, skills and place stay as he set them.', { details: { agentId: o.id } });
  }
  if (patch && typeof patch === 'object' && typeof (patch as Obj).managerId === 'string') (patch as Obj).managerId = who.real((patch as Obj).managerId as string);
  return { ...o, patch };
}

/**
 * Pause / Resume (0.3.24): patch.status may only be 'paused' or 'idle'. The dispatcher already holds a paused agent's wakes and
 * picks them up on the agent.upserted of the Resume (dispatcher.onAgentChanged), and redelivery schedules its retries again.
 * A Resume while a turn of the agent still runs keeps it 'working' – 'idle' would show a busy agent as free until its next step.
 */
function checkPause(ctx: HandlerContext, patch: Record<string, unknown>, agentId: string): void {
  if (!Object.hasOwn(patch, 'status')) return;
  const status = patch.status;
  if (!STATUS_FROM_OUTSIDE.some((allowed) => allowed === status)) {
    throw new WorkforceError('bad_request', "Only 'paused' (Pause) or 'idle' (Resume) can be set here.", { details: { param: 'patch.status' } });
  }
  if (status === 'idle' && ctx.services.dispatcher?.activity().some((turn) => turn.agentId === agentId && !turn.deviceId)) patch.status = 'working';
}

/**
 * The agents stopped with work open – presence 'open' (idle/presence.ts: not running, with open tasks) – for the `open` list of agent.activity (rpc/running-work.ts); and (08.12.2026) those whose due work waits for an account
 * (agents/dispatch-gate.ts), also with no open task (a chat line nobody can answer). Derived each time, never stored; []
 * when it cannot be read.
 */
export function openWorkOf(services: HandlerContext['services']): OpenWork[] {
  try {
    const working = new Set(allActivity(services.bus, services.dispatcher.activity()).map((run) => run.agentId));
    const out: OpenWork[] = [];
    for (const agent of services.org.list()) {
      const presence = presenceOf(services, agent, working.has(agent.id));
      if (presence.state !== 'open' && presence.state !== 'idle') continue;
      const held = services.dispatcher.heldWork?.(agent.id);
      if (presence.state === 'idle' && !held) continue;
      out.push({ agentId: agent.id, open: presence.open, ...(held ? { held } : {}) });
    }
    return out;
  } catch { return []; }
}

/** agents.archive by `by`, with an optional successor. */
export function archiveAgent(params: unknown, ctx: HandlerContext, by: string): { ok: true } {
  const o = input(params);
  onlyKeys(o, ['id', 'successorId']);
  const successorId = optId(o, 'successorId');
  ctx.services.org.archive(id(o), { by, ...(successorId ? { successorId } : {}) });
  return { ok: true };
}

/** What a Stop found on this PC: 'stopped' a running turn, 'ended' a run of this PC that is over, undefined: no such run here. */
export type StopHere = 'stopped' | 'ended' | undefined;

/**
 * Stops one of this PC's runs by its id. A turn counts as running from its start – the dispatcher knows it before its
 * run row is written (2F66178A) –, a row still marked running as well; a finished run has nothing to stop and the call
 * stays idempotent. Stopping by run id never hits another turn of the same agent (interrupt() without a chat stops
 * whatever runs). Also the Stop another PC forwards (devices/sync/live.ts).
 */
export async function cancelRunHere(services: Pick<HandlerContext['services'], 'runs' | 'dispatcher' | 'db'>, runId: string): Promise<StopHere> {
  const { dispatcher } = services;
  const turn = dispatcher.activity().find((entry) => entry.runId === runId && !entry.deviceId);
  const run = services.runs.get(runId);
  const open = run && (run.status === 'running' || run.status === 'queued');
  if (!turn && !open) return run ? 'ended' : undefined;
  const agentId = turn?.agentId ?? run!.agentId;
  const conversationId = turn ? turn.conversationId : run!.conversationId;
  if (dispatcher.cancelRun) return await dispatcher.cancelRun(runId) ? 'stopped' : 'ended';
  await dispatcher.interrupt(agentId, conversationId);
  return 'stopped';
}

// ---------------------------------------------------------------- O6: avatar image and 'Works on'

const FILE_ID = /^[a-f0-9]{64}$/;

/**
 * An image avatar must be an uploaded image; `deviceId` must be this PC (stored as none – the
 * default) or a linked PC (not revoked, not still pairing) – the targets the agents.update tool
 * accepts (tools/placement.ts resolveDevice).
 */
function checkPlacement(ctx: HandlerContext, patch: Record<string, unknown>, agentId: string): void {
  const avatar = patch.avatar as { kind?: unknown; value?: unknown } | null | undefined;
  if (avatar && typeof avatar === 'object' && avatar.kind === 'image') {
    const file = typeof avatar.value === 'string' && FILE_ID.test(avatar.value) ? ctx.services.files.get(avatar.value) : undefined;
    if (!file || !file.mime.startsWith('image/')) throw new WorkforceError('bad_request', 'Choose an uploaded image for the avatar.', { details: { param: 'patch.avatar' } });
  }
  const deviceId = patch.deviceId;
  if (typeof deviceId !== 'string') return;
  if (deviceId === ctx.services.devices.self().id) { patch.deviceId = null; return; }
  const pc = ctx.services.devices.list().find((device) => device.id === deviceId);
  if (!pc || pc.kind !== 'pc' || pc.status === 'revoked' || pc.status === 'pairing') {
    throw new WorkforceError('bad_request', 'Choose this PC or a linked PC.', { details: { param: 'patch.deviceId' } });
  }
  const refused = moveRefused(ctx.services, agentId, deviceId); // Umzug 21.11.2026: the agent's record could not go
  if (refused) throw new WorkforceError('unavailable', refused, { details: { param: 'patch.deviceId' } });
}

