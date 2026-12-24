// Org tools: who is in the company and editing agents (hiring, templates and archiving: agents-org.ts; giving work to a
// colleague is tasks.add / tasks.update for).
// Owns: agents.voices (org/voices.ts); agents.list (each agent with its avatar kind and palette colour, B-044, and its status: paused, working while it
// has a running run – chat/live.ts allActivity –, open while it is not running but has work left, else idle – 04.12.2026:
// idle/presence.ts presenceOf, with `open` (tasks)),
// agents.update (including the PC an agent works on, `device`, B-044 its home project – `home`, agent-home.ts –, who a report reports to, its space,
// its avatar colour, emoji or – B-044 – a portrait its own run made (rules: agent-avatar.ts), its speaking voice – MM3 – and a start model (`model`) checked against the
// catalog: exact id, bare provider model id or name, stored as the catalog id, a model several
// providers list as its available plan/local copy before an API key – RT4, resolved in agent-pin.ts; B-080: effort 'auto'
// drops a fixed effort, so each turn's work sets it again; B-083: a changed pin names the calling agent as who set it –
// ModelPolicy.pinBy, `self` on its own –, an unchanged one keeps its origin, a cleared one has none); my own mode
// changed here names the colleagues who work in that mode (modes/strategy.ts checkModeSwitch).
// Any agent updates any agent, itself included – hand-overs (managerId) too; OrgService refuses cycles. 06.12.2026: a save the
// database or a file refuses says so in the result (R61); with includeArchived agents.list also shows archived agents that
// never worked here, marked untouched (R57: their folders stay).
// Umzug 21.11.2026: `device` on another of the person's PCs moves the agent there with its record – refused while that PC
// is out of reach, the result says what happens (agents/move.ts does it) – and `homes` names the PCs it is at home on
// (names or ids of the person's own PCs, stored as ids with the PC it runs on; [] = all of them, the default): its files and
// browser sign-ins are kept among them. 17.12.2026 (owner): nothing moves an agent by itself – only this call or the person.
// B-078 (D15): SYSTEM.md is each agent's own – `instructions` are the calling agent's whole SYSTEM.md; for another
// agent they are left out and the result says that I tell them in a chat (every other field stays open; the person
// edits everything in the app).
// Never: changes a photo the person chose or sets an image its own run did not make, points
// an agent at a revoked, unknown or non-PC device (resolveDevice decides, like for tool calls), or
// pin a model the catalog does not know or a specialist that cannot run an agent.

import type { ToolContext, ToolDef } from '../types.ts';
import { MAX_SYSTEM_MD } from '../../../shared/model/agent-core.ts';
import { failure, json } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { resolveDevice } from '../placement.ts';
import type { Agent, AgentPatch } from '../../../shared/model/org.ts';
import type { Effort } from '../../../shared/model/providers.ts';
import { freeVoice, offeredVoices } from '../../../shared/model/voice-catalog.ts';
import { avatarPatch, portraitLine, type AvatarArgs } from './agent-avatar.ts';
import { agentByRef, managerRef, noAgent, severalNamed } from './agent-ref.ts';
import { HOME_ARG, applyHome, homeAction } from './agent-home.ts';
import { pinFor } from './agent-pin.ts';
import { clip, defineTool, internal } from './util.ts';
import { checkModeSwitch, knownMode } from '../../modes/strategy.ts';
import { paletteIndex } from '../../org/avatar.ts';
import { ROLE_MAX } from '../../org/validate.ts';
import { homeElsewhere, homesOf, isCeoPc, selfId } from '../../devices/sync/home.ts'; // Umzug 21.11.2026: where its turns run, the person's own PCs
import { moveRefused, movingMyself } from '../../agents/move.ts';
import { allActivity } from '../../chat/live.ts';
import { presenceOf } from '../../idle/presence.ts';
import { voiceList } from '../../org/voices.ts';

/** Review L3: what agents.update says when a part of my work tries to change my own PC. */
export const OWN_MOVE_IN_PART = 'I change my own PC from my main turn, not from a part of my work – this part goes on where it is.';

/** B-078: what agents.update says when I send another agent's instructions. */
function notMineLine(name: string): string {
  return `SYSTEM.md is ${name}'s own – they write it themselves. I tell ${name} in a chat what I would change there (chat.open, or the group we work in), and they take in what fits.`;
}

/** 06.12.2026 (R57): why an archived agent without runs, chats or tasks still has a folder in <data>/agents. */
const UNTOUCHED = 'never worked here: a first-run Manager retired when its PC joined the company, or a hire undone at once; its folder stays for a restore';

const listAgents = defineTool<{ team?: string; includeArchived?: boolean }>({
  name: 'agents.list',
  description: 'Lists my colleagues with id, name, role, team, manager, space, PC and status. The status is working, open (not running, with how many open tasks), idle or paused; an archived one shows archivedAt, one that never worked here untouched. What someone really did lately is in agents.log.',
  inputSchema: { type: 'object', properties: { team: { type: 'string' }, includeArchived: { type: 'boolean', description: 'true: archived ones too.' } }, additionalProperties: false },
  category: 'read',
  needs: {},
  describe: () => internal('List agents'),
  async run(args, ctx) {
    const agents = ctx.services.org.list({ includeArchived: args.includeArchived, untouched: args.includeArchived }).filter((agent) => !args.team || agent.team === args.team);
    // 06.12.2026 (R57): an archived agent that left no trace – a first-run Manager retired when its PC joined – keeps its folder.
    const traced = args.includeArchived ? new Set(ctx.services.org.list({ includeArchived: true }).map((agent) => agent.id)) : undefined;
    const spaceNames = new Map(ctx.services.org.spaces().map((space) => [space.id, space.name]));
    const severalPcs = otherPcs(ctx); // 21.11.2026: with another PC linked, every colleague names its PC – the same rule as the app's "Runs on"
    const working = new Set(allActivity(ctx.services.bus, ctx.services.dispatcher.activity()).map((run) => run.agentId)); // a running run, here or on another own PC
    const local = agents.map((agent) => {
      const presence = presenceOf(ctx.services, agent, working.has(agent.id)); // derived each time (idle/presence.ts), never stored
      return {
        id: agent.id, name: agent.name, role: agent.role, team: agent.team, managerId: agent.managerId,
        spaceId: agent.spaceId, space: agent.spaceId ? spaceNames.get(agent.spaceId) : undefined,
        mode: agent.mode, status: presence.state, me: agent.id === ctx.agent.id || undefined,
        ...(presence.state === 'open' ? { open: presence.open } : {}),
        worksOn: severalPcs || agent.deviceId ? deviceName(ctx, agent.deviceId) : undefined,
        archivedAt: agent.archivedAt, // E1256AE5: with includeArchived an archived colleague says so
        ...(agent.archivedAt && traced && !traced.has(agent.id) ? { untouched: UNTOUCHED } : {}),
        avatar: agent.avatar.kind, color: agent.avatar.color ?? paletteIndex(agent.id), // B-044: skill page team/portrait
        ...(agent.look ? { look: agent.look } : {}), // 3.4.24: the team's look lines – team/portrait reads them for the mix-up check
        ...(agent.voice?.name ? { voice: agent.voice.name } : {}), // 3.4.24: its own voice – the skill picks one no teammate has
      };
    });
    return json(local);
  },
});

type UpdateArgs = {
  agent?: string; name?: string; role?: string; instructions?: string; mode?: string; skills?: string[]; team?: string; effort?: Effort | 'auto'; model?: string; device?: number; homes?: number[];
  manager?: string; space?: string; avatar?: AvatarArgs; look?: string; voice?: { name?: string; speed?: number; tone?: 'low' | 'high' }; home?: string; reason?: string;
};

/** Who an agent reports to and where it works. */
function placementPatch(args: UpdateArgs, ctx: ToolContext): Partial<Agent> | string {
  const org = ctx.services.org;
  const patch: Partial<Agent> = {};
  const unclear = severalNamed(ctx, args.manager);
  if (unclear) return unclear;
  if (args.manager !== undefined) patch.managerId = managerRef(ctx, args.manager) || undefined; // '' = reports to the person; OrgService refuses cycles
  if (args.space !== undefined) {
    const space = org.spaces().find((entry) => entry.id === args.space);
    if (!space) return 'This space does not exist or is archived (spaces.list shows the active ones).';
    patch.spaceId = space.id;
  }
  return patch;
}

/** A voice of this company's calls for `agentId` that no teammate has (shared/model/voice-catalog.ts freeVoice). */
function pickVoice(ctx: ToolContext, agentId: string, tone?: 'low' | 'high'): string | undefined {
  const team = ctx.services.org.list().filter((agent) => agent.id !== agentId).map((agent) => agent.voice?.name);
  return freeVoice(offeredVoices(ctx.services.accounts.list()), team, Math.random, tone)?.id;
}

const updateAgent = defineTool<UpdateArgs>({
  name: 'agents.update',
  oldFields: { agentId: 'agent', managerId: 'manager', spaceId: 'space' },
  description: "Changes an agent or myself. It sets name, role, instructions, mode, model, effort, PC, manager, look and voice. Each agent writes its own SYSTEM.md; what I would change in a colleague's I tell them in a chat.",
  inputSchema: {
    type: 'object',
    properties: {
      agent: { type: 'string', description: 'Id or name; default me.' }, name: { type: 'string', minLength: 1, maxLength: 60 }, role: { type: 'string', maxLength: ROLE_MAX },
      instructions: { type: 'string', maxLength: MAX_SYSTEM_MD, description: 'My own SYSTEM.md, whole: my role and what I have here. The app adds the team\'s standard text each turn; a "# How I work" of my own, as its first part, stands in that one\'s place.' },
      mode: { type: 'string', description: 'Its default mode.' }, skills: { type: 'array', items: { type: 'string' }, maxItems: 50, description: "Skills beyond its mode's." },
      team: { type: 'string' },
      effort: { type: 'string', enum: ['auto', 'none', 'low', 'medium', 'high', 'xhigh', 'max'], description: "For all its turns; auto: each turn's work sets it. One hard step or task I raise with models.set." },
      model: { type: 'string', description: 'The model it settles on: the smallest that does the hardest step of its work as well as the strongest would. It runs there from its next context, since another model rereads the whole context, and stays on it until it, its lead or the person names another. "" is automatic: its kind settles it, leading on the frontier tier, executing on the strong one.' },
      device: { type: 'integer', minimum: 1, description: "The number of the PC it works on. On one of the person's own PCs its turns run there too, with its record; elsewhere its computer, browser and phone tools use it. An agent stays on its PC, also while that PC is off, and its work waits there; so I move it when the person asks for it." },
      homes: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: 20, description: "The person's own PCs it is at home on, by number: its home-project files and browser sign-ins are kept on them too, so a move among them finds them. [] (the default): all of them, one linked later too." },
      manager: { type: 'string', description: 'Id or name; "" is the person. This is how I hand my team over.' }, space: { type: 'string' },
      avatar: {
        type: 'object', properties: { color: { type: 'integer', minimum: 0, maximum: 5 }, emoji: { type: 'string', maxLength: 16 }, fileId: { type: 'string', pattern: '^[a-f0-9]{64}$' } }, additionalProperties: false,
        description: '{emoji} ("" shows the initials), {color: 0–5} or {fileId} of a portrait my run made; a photo the person chose stays.',
      },
      look: { type: 'string', maxLength: 240, description: 'My look in one line: at least two things visible at thumbnail size (hair outline, face shape or age, collar). "" clears it. knowledge.open team/portrait shows how.' },
      voice: { type: 'object', properties: { name: { type: 'string', maxLength: 40 }, speed: { type: 'number', minimum: 0.25, maximum: 4 }, tone: { type: 'string', enum: ['low', 'high'] } }, additionalProperties: false, description: '{name, speed, tone}. A name from agents.voices, or "auto": the app picks one no teammate has, with tone "low" for a name that reads as a man\'s, "high" for a woman\'s. {} restores the defaults. Speed (0.25–1.5) works on OpenAI Realtime; Live and Gemini ignore it. A shared voice speaks with the session owner\'s settings.' }, home: HOME_ARG, reason: { type: 'string', maxLength: 300, description: 'Shown in the summary.' },
    },
    additionalProperties: false,
  },
  category: 'agents',
  needs: { more: (args, ctx) => (typeof args.agent === 'string' && args.agent.trim() && args.agent.trim() !== ctx.agentId && ctx.resource !== ctx.agentId ? [{ capability: 'team' }] : []) }, // another agent: team; my own name is me (describe's resource)
  describe: (args, ctx) => {
    const agent = agentByRef(ctx, args.agent);
    const id = agent?.id ?? args.agent ?? ctx.agent.id;
    const reason = args.reason?.trim();
    const name = agent?.name ?? id;
    const home = args.home === undefined ? undefined : homeAction(ctx, args.home);
    const parts = [
      args.mode === undefined ? '' : `mode ${args.mode}`,
      args.device === undefined ? '' : `works on ${worksOnLabel(ctx, args.device)}`,
      args.homes === undefined ? '' : args.homes.length ? `at home on ${args.homes.map((value) => worksOnLabel(ctx, value)).join(', ')}` : 'at home on all of my PCs',
      args.manager === undefined ? '' : `reports to ${ctx.services.org.get(managerRef(ctx, args.manager))?.name ?? args.manager}`,
      args.space === undefined ? '' : `moves to ${ctx.services.org.spaces().find((space) => space.id === args.space)?.name ?? args.space}`,
      home?.part ?? '',
    ].filter(Boolean);
    return {
      summary: `Update agent ${name}${parts.length ? `: ${parts.join(', ')}` : ''}${reason ? ` (${clip(reason, 160)})` : ''}`,
      resource: home?.resource ?? id, reversible: true, external: false,
    };
  },
  async run(args, ctx) {
    const target = agentByRef(ctx, args.agent);
    if (!target) return failure(noAgent(ctx, args.agent));
    const targetId = target.id;
    const mode = args.mode === undefined ? undefined : knownMode(ctx.services, args.mode); // refused before anything changes, a move included
    if (mode && 'error' in mode) return failure(mode.error);
    const patch: AgentPatch = {};
    const ranOn = turnsRunOn(ctx, targetId); // Umzug 21.11.2026: undefined = its turns run here
    if (args.device !== undefined) {
      if (ctx.split && targetId === ctx.agent.id) return failure(OWN_MOVE_IN_PART); // review L3: a part never moves (and so stops) itself
      const pc = resolveDevice(ctx.services, args.device);
      if ('error' in pc) return failure(pc.error);
      const refused = pc.self ? undefined : moveRefused(ctx.services, targetId, pc.id); // it moves there (agents/move.ts)
      if (refused) return failure(refused);
      patch.deviceId = pc.self ? undefined : pc.id; // this PC is the default (no deviceId)
    }
    if (args.homes !== undefined) {
      const homes = homesPatch(ctx, args.homes, patch.deviceId ?? (args.device === undefined ? ranOn : undefined), targetId === ctx.agent.id ? 'I am' : `${target.name} is`);
      if (typeof homes === 'string') return failure(homes);
      patch.homes = homes;
    }
    const placed = placementPatch(args, ctx);
    if (typeof placed === 'string') return failure(placed);
    Object.assign(patch, placed);
    if (args.avatar !== undefined) {
      const avatar = await avatarPatch(ctx, target, args.avatar); // B-059: may shrink an oversized PNG portrait
      if (typeof avatar === 'string') return failure(avatar);
      patch.avatar = avatar;
    }
    if (args.name !== undefined) patch.name = args.name;
    if (args.role !== undefined) patch.role = args.role;
    const notMine = args.instructions !== undefined && targetId !== ctx.agent.id ? notMineLine(target.name) : undefined;
    if (args.instructions !== undefined && !notMine) patch.instructions = args.instructions;
    if (mode) patch.mode = mode.mode.key;
    const advice = mode && targetId === ctx.agent.id ? checkModeSwitch(ctx.services, { agentId: ctx.agent.id, mode: ctx.mode, to: mode.mode.key }).advice : undefined;
    if (args.skills !== undefined) patch.skills = args.skills;
    if (args.team !== undefined) patch.team = args.team;
    if (args.look !== undefined) patch.look = args.look;
    if (args.voice !== undefined) {
      const { tone, ...voice } = args.voice; // tone only steers "auto"; it is not stored
      const picked = voice.name === 'auto' ? pickVoice(ctx, targetId, tone) : undefined;
      if (voice.name === 'auto' && !picked) return failure('No call voice is offered here yet – the task waits on a speech model.');
      patch.voice = picked ? { ...voice, name: picked } : voice; // OrgService validates the name
    }
    let pin: { pin?: string; note?: string } | undefined;
    if (args.effort !== undefined || args.model !== undefined) {
      const checked = args.model === undefined ? undefined : await pinFor(ctx, args.model);
      if (checked && 'error' in checked) return failure(checked.error);
      pin = checked;
      const { effort: fixed, pinBy: setBy, ...rest } = target.modelPolicy ?? {};
      // B-080 (live 06.11.: Konrad's "max for all" ran every turn at max and could not be cleared): 'auto' drops the fixed effort.
      const effort = args.effort === undefined ? fixed : args.effort === 'auto' ? undefined : args.effort;
      // B-083: who set my start model – a new pin is the caller's; an unchanged one (or no pin argument) keeps its origin.
      const pinBy = !pin ? setBy : !pin.pin ? undefined : pin.pin === rest.pin ? setBy
        : { name: ctx.agent.name, at: ctx.services.clock.now(), ...(targetId === ctx.agent.id ? { self: true } : {}) };
      patch.modelPolicy = { ...rest, ...(effort ? { effort } : {}), ...(pin ? { pin: pin.pin } : {}), ...(pinBy ? { pinBy } : {}) };
    }
    if (notMine && !Object.keys(patch).length && args.home === undefined) return failure(`Nothing written. ${notMine}`);
    // Umzug 21.11.2026: my own move ends this turn right after this call, not inside it (agents/move.ts movingMyself).
    const mine = args.device !== undefined && targetId === ctx.agent.id ? movingMyself(ctx.services, targetId, ctx.runId) : undefined;
    let updated: Agent;
    try {
      updated = args.home !== undefined && !Object.keys(patch).length ? target : ctx.services.org.update(targetId, patch, { by: ctx.agent.id, runId: ctx.runId, reason: args.reason }); // B-044: home alone = agent.json only
    } catch (error) {
      if (error instanceof WorkforceError) throw error;
      // 06.12.2026 (R61): a refused save – a database constraint, a file – says what refused it instead of "Something went wrong".
      ctx.services.log.warn('agents.update not saved', { agentId: targetId, error: String(error) });
      return failure(`Nothing was saved: the record of ${target.name} could not be written (${clip(error instanceof Error ? error.message : String(error), 160)}). It was logged.`);
    } finally {
      mine?.();
    }
    if (args.avatar?.fileId !== undefined && target.avatar.value !== updated.avatar.value) portraitLine(ctx, updated);
    const runsOn = turnsRunOn(ctx, targetId);
    const moved = args.device === undefined || runsOn === ranOn ? undefined : targetId === ctx.agent.id
      ? `I move to ${deviceName(ctx, runsOn)}; this turn ends here, my next turn runs there.`
      : `${updated.name} moves to ${deviceName(ctx, runsOn)}; a turn of ${updated.name} that runs now ends at its next step and goes on there.`;
    return json({
      ok: true, agentId: updated.id, ...(args.device !== undefined ? { worksOn: deviceName(ctx, updated.deviceId) } : {}), ...(moved ? { moved } : {}),
      ...(args.homes === undefined ? {} : { homes: homesOf(ctx.services.db, updated).map((id) => deviceName(ctx, id)) }),
      ...(pin?.pin ? { model: pin.pin } : {}), ...(pin?.note ? { note: pin.note } : {}), ...(notMine ? { instructions: `Left as it is. ${notMine}` } : {}),
      ...(args.home === undefined ? {} : applyHome(ctx, targetId, args.home)), ...(advice ? { advice } : {}),
    });
  },
});

/**
 * The ids of the PCs named in `homes` – the person's own PCs only – with the PC the agent runs on (`runsOn`, undefined =
 * this PC) first; none for []. A text says which name is no such PC (`who`: "I am" or "<Name> is").
 */
function homesPatch(ctx: ToolContext, homes: number[], runsOn: string | undefined, who: string): string[] | string {
  if (!homes.length) return [];
  const self = selfId(ctx.services.db);
  const ids = [runsOn ?? self];
  for (const value of homes) {
    const pc = resolveDevice(ctx.services, value);
    if ('error' in pc) return pc.error;
    const id = pc.self ? self : pc.id;
    if (!id || !(pc.self || isCeoPc(ctx.services.db, id))) return `${who} at home on the PCs of the company's CEOs; ${pc.name} is not one of them.`;
    ids.push(id);
  }
  return [...new Set(ids.filter(Boolean))];
}

/** Whether this PC has another PC linked (then where each agent runs tells them apart). */
function otherPcs(ctx: ToolContext): boolean {
  try { return ctx.services.devices.list().some((device) => device.kind === 'pc' && !device.self && device.status !== 'revoked' && device.status !== 'pairing'); } catch { return false; }
}

/** The PC name for a device id (undefined = this PC); unknown ids stay as they are. */
function deviceName(ctx: ToolContext, deviceId: string | undefined): string {
  try {
    const self = ctx.services.devices.self();
    if (!deviceId || deviceId === self.id) return self.name;
    return ctx.services.devices.list().find((device) => device.id === deviceId)?.name ?? deviceId;
  } catch {
    return deviceId ?? 'this PC';
  }
}

/** Where the agent's turns run: another PC of mine, undefined = here (also where the PCs cannot be read). */
function turnsRunOn(ctx: ToolContext, agentId: string): string | undefined {
  try { return homeElsewhere(ctx.services, agentId); } catch { return undefined; }
}

/** The summary text for a `device` value: the resolved PC's name, else the value as given. */
function worksOnLabel(ctx: ToolContext, value: number): string {
  const pc = resolveDevice(ctx.services, value);
  return 'error' in pc ? `PC ${value}` : pc.name;
}

const listVoices = defineTool<Record<string, never>>({
  name: 'agents.voices',
  description: "Lists the voices this company's calls can speak. Each comes with its id, its tone (low or high) and the agents who have it. agents.update takes one as voice: {name}.",
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  category: 'read',
  needs: {},
  describe: () => internal('List voices'),
  async run(_args, ctx) {
    return json(voiceList(ctx.services));
  },
});

export const agentTools: ToolDef[] = [listAgents, updateAgent, listVoices];
