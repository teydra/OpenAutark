// tools.find / tools.call: the two meta tools beside every core set (tools/core-sets.ts). tools.find's description names the
// families they reach here (findDescription; the registry's offerFor fills it), so the prompt names no tool of its own.
// tools.find answers which tools fit a job, best first, out of every tool that can work here (the registry's specsFor; a
// tool that cannot work here answers why: cannotWork). Its first answer carries what a call needs: the best hit's whole
// description and schema, the schema of every other small hit (else its compact arguments); exact names get their schemas in order.
// Ranking: the name's parts, a short keyword index per tool family, the description's words.
// tools.call runs one of those tools: the registry unwraps it (registry.ts callThrough) and runs the target under its own
// name and this call's id, so validation, journal and result are a direct call's. Its `company` runs the target in another
// company on this PC (placement.ts placeCompany; companies.list is registered with these two); tools.find run that way
// lists what that company has, for an agent that runs a hit with the same `company` (22.12.2026).
// Owns: their wording and argument shapes, the keyword index, the compact argument line, the family words, the name
// normalisation (wire names, the hub's mcp__workforce__ prefix), why a name runs nothing here (unknownTool, cannotWork)
// and calledTool for counting. Never: runs a tool itself, offers a tool that cannot work here, or nests tools.call.

import type { ModeInfo } from '../../../shared/model/knowledge.ts';
import type { ToolContext, ToolDef, ToolSpec } from '../types.ts';
import { failure, text } from '../types.ts';
import { CALL_TOOL, FIND_TOOL, META_TOOLS, appTool, coreNames } from '../core-sets.ts';
import { COMPANY_ARG, isRecord } from '../placement.ts';
import { companyTools } from './companies.ts';
import { PHONE_LINKED } from '../../phone/linked.ts';
import { shownName, todaysCall } from '../old-names.ts';
import { clip, defineTool, internal } from './util.ts';
import { chatToolOn } from '../../agents/chat-tool.ts';

const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 12;
/** A hit after the first shows its whole schema up to this size (else its compact arguments). */
const SMALL_SCHEMA = 400;
const HUB_PREFIX = 'mcp__workforce__';
/** The engine that names our tools under HUB_PREFIX (engines/claude/engine.ts id). */
const CLAUDE_ENGINE = 'claude';

/** A short keyword index: a family prefix ('calendar.') or a full name → words people use for that work. */
const KEYWORDS: Readonly<Record<string, string>> = {
  'calendar.': 'calendar appointment meeting event free slot gap day agenda busy connect ics google',
  'agents.': 'agent colleague team hire staff org role',
  'agents.split': 'split parallel fork worker subtask fan-out pipeline verify ultra', // B-057
  'chat.': 'chat message conversation post channel notes members invite direct dm edit delete archive reply',
  'people.': 'people person colleague employee human staff directory coworker',
  'tasks.': 'task quest to-do todo work give delegate handoff hand over assign ask person question wait done finish drop status owner thread prepare errand schedule later remind reminder recurring routine repeat daily weekly timer wake calendar watch hook',
  'knowledge.': 'memory recall note fact preference source document skill procedure instructions how-to reference style example wrote person voice tone library open load public shared others published strangers',
  'memory.': 'memory remember note fact preference pin pinned forget',
  'skills.': 'skill procedure instructions how-to save write',
  'media.': 'image picture photo video audio sound music speech voice transcribe generate draw clip',
  'media.speak': 'send message voicemail sprachnachricht read aloud tts', // 2.1.122: "send a voice message" found the agents' voices
  'browser.': 'browser website page site click form login sign-in tab download',
  'computer.': 'screen desktop window mouse keyboard click app gui',
  'phone.': 'phone android mobile adb smartphone', // 17.11.2026: phone questions found mail tools
  // A code or a notification is read off the screen, so these words rank the two reading tools, not the ADB setup ones.
  'phone.act': 'tap swipe type press key click notification notifications sms code authenticator 2fa otp quick settings back home recents',
  'phone.status': 'adb get-state wait-for-device dumpsys display power battery charging network storage model android version autark app link',
  'phone.install': 'adb install apk Android sideload',
  'phone.setting': 'adb shell settings get put Android system secure global',
  'phone.apps': 'adb shell pm list packages uninstall disable enable clear am force-stop Android',
  'phone.notifications': 'notification notifications messages whatsapp telegram signal sms chat unread incoming read new',
  'phone.notification_action': 'notification reply answer respond mark read dismiss snooze whatsapp telegram signal sms message action',
  'phone.code': '2fa two-factor verification code otp sms login sign-in one-time passcode pin tan authenticator mfa',
  'phone.logcat': 'adb logcat Android logs diagnostics priority tag package autark app link',
  'phone.emulator': 'Android SDK emulator AVD boot headless virtual device',
  'phone.script': 'run code javascript script android api gps location position coordinates sensor bluetooth permission gallery album photo picture video delete trash rename move sort find files on the phone',
  'phone.files': 'android phone files photos videos shared storage list copy pull download push upload resume',
  'phone.push_media': 'android phone gallery video photo picture song music save play open send movies mediastore',
  'phone.authenticator_code': '2fa authenticator totp code google microsoft authy aegis mfa stripe login sign-in',
  'phone.screen_dark': 'screen dark off black broken display keep off no wake',
  'phone.ask_use': 'android phone use off switch on enable accessibility permission ask request notification turn on allow',
  'phone.ui_tree': 'screen notification sms code authenticator 2fa otp text read elements',
  'secrets.': 'password secret credential token key vault login 2fa',
  'secrets.import': 'import export csv env dotenv file bitwarden browser saved passwords logins chrome edge firefox brave opera vivaldi safari', // 04.11.2026: a password export or a .env by its path
  'secrets.export': 'export download file passwords logins backup', // B-075
  'secrets.delete': 'delete remove clear passwords logins', // B-075
  'spend.': 'money budget purchase payment receipt invoice cost',
  'files.': 'file folder read write directory path',
  'files.write': 'save create append binary bytes base64 image screenshot',
  'files.edit': 'edit replace change line string patch modify',
  'files.delete': 'delete remove erase clean cleanup rmdir rd rm recursive worktree node_modules dist folder trash recycle bin gone permanent permanently for good', // task_7ja3mcr6
  'shell.': 'terminal command run script bash powershell cmd console linked pc remote secret env environment',
  'cloud.': 'cloud machine vm server linux remote job build compile test long download convert background run elsewhere',
  'web.': 'web internet search url page online',
  'models.': 'model llm compare stronger cheaper',
  'devices.': 'pc device linked computer transfer send fetch',
  'modes.': 'mode specialist',
  'accounts.': 'account sign-in login plan subscription',
  'spaces.': 'space area branch brand private', // B-075: "company" finds companies.list – a space is an area inside one company
  'companies.': 'company firm firma profile other', // B-075: the companies on this PC; tools.call with company acts in one
  decide: 'choose choice pick option decision',
  'call.room_reply': 'meeting room suggestion request decline invitation',
  'call.ask': 'meeting room ask question answer person',
  'clipboard.': 'zwischenablage copied copy paste shared',
  'call.presence': 'meeting room participants people present agents',
  'call.ring': 'call ring phone talk voice speak', // B-081
  'call.say': 'call voice say speak tell correct live', // calls rebuilt (P2)
  'call.invite': 'call bring join add pull knock ring invite', // Calls rebuilt (P3)
  'call.leave': 'call leave background hang up step back', // Calls rebuilt (P3)
  'call.show': 'call meeting show share present screen window app area picture image video camera tile look avatar stop',
  'call.outside': 'meeting google meet microsoft teams zoom link join guest share screen window area present leave',
  'ui.help': 'rich answer block chart table mini-app widget',
  'feedback.report': 'bug idea problem report maker developer feedback screen recommend good website place source',
};

const STOP: ReadonlySet<string> = new Set(['a', 'an', 'the', 'to', 'of', 'for', 'and', 'or', 'in', 'on', 'at', 'by', 'with', 'from', 'my', 'me', 'i', 'it', 'is', 'do', 'how', 'what', 'which', 'tool', 'tools', 'want', 'need', 'can', 'this', 'that', 'some', 'find', 'use', 'get', 'make']);

const words = (value: string): string[] => value.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 1 && !STOP.has(word));
/** Same word, or one a prefix of the other when both have at least four letters ("remind" ~ "reminders"). */
const same = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** Our dotted name for what an agent wrote: a wire name ("ui__help"), the hub's qualified name or the dotted name. */
export function normalizeName(raw: string): string {
  const name = raw.trim().startsWith(HUB_PREFIX) ? raw.trim().slice(HUB_PREFIX.length) : raw.trim();
  return name.replace(/__/g, '.').toLowerCase();
}

/** The target of a tools.call: its normalised name and arguments ({} when none; top-level extras as arguments). B-075:
 *  `company` beside args is the company it runs in, kept apart from the arguments (a tool may have its own `company`). */
export function callTarget(args: unknown): { name: string; args: Record<string, unknown>; company?: unknown } | { error: string } {
  if (!isRecord(args) || typeof args.name !== 'string' || !args.name.trim()) return { error: 'tools.call needs the tool\'s name: {"name": "<a tool from tools.find>", "args": {…}}.' };
  let inner: unknown = args.args;
  if (typeof inner === 'string') { try { inner = JSON.parse(inner); } catch { /* reported below */ } }
  const extra = Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'name' && key !== 'args'));
  const { [COMPANY_ARG]: company, ...rest } = extra;
  if (inner === undefined) inner = extra; // a model that put the arguments beside the name (a `company` there is placed like one in args)
  else if (Object.keys(rest).length) return { error: `tools.call takes only name, args and company – put ${Object.keys(rest).join(', ')} inside args.` };
  if (!isRecord(inner)) return { error: 'tools.call: args must be an object with the tool\'s arguments.' };
  const name = normalizeName(args.name);
  if (name === CALL_TOOL) return { error: 'tools.call runs another tool, not itself: name the tool I want.' };
  return company === undefined || inner === extra ? { name, args: inner } : { name, args: inner, company };
}

/** The tool a call runs (turn-attempt counts and labels it so): a tools.call's target, and with `get` an old name's current tool. */
export function calledTool(name: string, args: unknown, get?: (name: string) => ToolDef | undefined): { name: string; args: unknown } {
  const target = name === CALL_TOOL ? callTarget(args) : { name, args };
  if ('error' in target) return { name, args };
  return get ? todaysCall(get, target.name, target.args) : target;
}

/** Why a registered tool is not offered here, with the reason the registry judged by (`tool`: the registered definition –
 *  what it needs here says why itself, its worksWhen). */
export function cannotWork(name: string, tool?: Pick<ToolDef, 'modes' | 'worksWhen'>): string {
  const why = tool?.worksWhen?.why;
  if (why) return why(name);
  if (tool?.modes?.length) return `${name} works in mode ${tool.modes.join(' or ')}.`;
  return `${name} cannot work here right now.`;
}

/** A tool of this name is registered (a registry without the lookup counts as none). */
const registered = (ctx: ToolContext, name: string): boolean => { try { return Boolean(ctx.services.tools.get(name)); } catch { return false; } };
/** The name tools.find shows for what was asked: an old name's current tool. */
const listedName = (ctx: ToolContext, name: string): string => { try { return shownName((asked) => ctx.services.tools.get(asked), name); } catch { return name; } };

function modeOf(ctx: ToolContext): ModeInfo | undefined {
  try { return ctx.services.modes.get(ctx.mode); } catch { return undefined; }
}

/** The calling engine (the run's live activity) – its direct offer; undefined when unknown. */
function engineOf(ctx: ToolContext): { ownTools: boolean; via: 'mcp' | 'native' } | undefined {
  try {
    const entry = ctx.services.dispatcher?.activity?.().find((item) => item.runId === ctx.runId);
    const id = entry?.engine;
    if (!id) return undefined;
    const caps = ctx.services.engines.get(id).caps;
    return { ownTools: caps.ownTools, via: caps.dynamicTools ? 'native' : 'mcp' };
  } catch {
    return undefined;
  }
}

/** What the agent can use here, without the meta tools; undefined when the mode is unknown. */
function usableSpecs(ctx: ToolContext, mode: ModeInfo | undefined): ToolSpec[] | undefined {
  if (!mode) return undefined;
  try { return ctx.services.tools.specsFor(ctx.agent, mode).filter((spec) => !META_TOOLS.includes(spec.name)); } catch { return undefined; }
}

/** The app's own methods (rpc/) are no tools: an agent that calls one by name (settings.update) hears where it runs. */
const APP_METHODS = "A method of the app (settings.update, files.upload …) is no tool: I run it in the shell, wf call <method> '<json>' (PowerShell: '<json>' | wf call <method> -).";

/** 16.12.2026 (research item 6): an unknown name with the three tools tools.find ranks closest to it. `guest`: an agent of
 *  another company on this PC asked for it here (22.12.2026). */
export function unknownTool(name: string, specs: readonly ToolSpec[], guest = false): string {
  const near = rankTools(specs, name, 3).map((spec) => spec.name);
  const closest = near.length ? ` Closest: ${near.join(', ')}.` : '';
  if (guest) return `This company has no tool "${name}".${closest} tools.find, run through tools.call with the same company, finds what it has.`;
  return `Unknown tool "${name}".${closest} tools.find lists what I can use here. ${APP_METHODS}`;
}

function typeOf(prop: Record<string, unknown>): string {
  if (Array.isArray(prop.enum)) { const values = prop.enum.map(String); return values.length > 6 ? `${values.slice(0, 6).join('|')}|…` : values.join('|'); }
  const type = Array.isArray(prop.type) ? prop.type.join('|') : typeof prop.type === 'string' ? prop.type : prop.oneOf || prop.anyOf ? 'several forms' : 'any';
  if (type === 'array') { const items = isRecord(prop.items) ? typeOf(prop.items) : 'any'; return items.includes('|') ? `(${items})[]` : `${items}[]`; }
  if ((type === 'integer' || type === 'number') && (typeof prop.minimum === 'number' || typeof prop.maximum === 'number')) return `${type} ${prop.minimum ?? ''}–${prop.maximum ?? ''}`;
  return type;
}

/** "query*: string, limit: integer 1–20, kinds: (a|b)[]" – * marks a required argument. */
export function compactArgs(schema: Record<string, unknown>): string {
  const props = isRecord(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  const parts = Object.entries(props).map(([key, prop]) => `${key}${required.has(key) ? '*' : ''}: ${isRecord(prop) ? typeOf(prop) : 'any'}`);
  return parts.length ? clip(parts.join(', '), 300) : 'none';
}

/** The description's first sentence ("e.g." / "i.e." do not end it). */
const firstSentence = (description: string): string => description.split(/(?<=[.!?])(?<!\b(?:e\.g|i\.e)\.)\s/)[0]?.trim() ?? '';

/** The one-line purpose: the first sentence, clipped. */
export const purpose = (description: string): string => clip(firstSentence(description), 160);

function keywordsOf(name: string): string[] {
  const family = `${name.split('.')[0]}.`;
  return words([KEYWORDS[family] ?? '', Object.hasOwn(KEYWORDS, name) ? KEYWORDS[name] : ''].join(' '));
}

/** The specs that fit `query`, best first (score: name part 4, keyword 3, description word 1 per query word). */
export function rankTools(specs: readonly ToolSpec[], query: string, limit: number): ToolSpec[] {
  const asked = [...new Set(words(query))];
  if (!asked.length) return [];
  const scored = specs.map((spec) => {
    const parts = words(spec.name.replace(/[._-]/g, ' '));
    const keys = keywordsOf(spec.name);
    const described = words(spec.description);
    const score = asked.reduce((sum, word) => sum + (parts.some((part) => same(part, word)) ? 4 : keys.some((key) => same(key, word)) ? 3 : described.some((item) => same(item, word)) ? 1 : 0), 0);
    return { spec, score };
  });
  return scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score || (a.spec.name < b.spec.name ? -1 : 1)).slice(0, limit).map((item) => item.spec);
}

/** The names this agent is offered directly here (its core set). */
const directNames = (ctx: ToolContext, mode: ModeInfo): Set<string> => coreNames(mode, engineOf(ctx), chatToolOn(ctx.services));

/** B-080 (live 06.–08.11.: mail queries found chat and device tools while no mailbox was connected): a mail query names where my mail tools come from. */
const MAIL = /\b(e-?mails?|mail|mailbox|smtp|imap|inbox|bounces?|postfach)\b/i;

/** The mail line – only for a mail query and only while no app.<id>.send is usable here, so it never reads as a setup step (G1). */
const mailHint = (query: string, usable: readonly ToolSpec[]): string => MAIL.test(query) && !usable.some((spec) => /^app\.[^.]+\.send$/.test(spec.name))
  ? 'My mail tools (app.<name>.send, reply, search, read) come from a mailbox in <data>/connectors/mail.json – address plus password as secret://<id>, knowledge.open autark/connected-apps; it connects within a second, and its Sent folder then holds every mail I send.'
  : '';

/** A query about a phone (17.11.2026: an agent asked the person for an SMS code while no phone was linked). */
const PHONE_WORDS = /\b(phones?|android|smartphone|adb|sms|otp|2fa|authenticator)\b/i;

/** The phone line – only for a phone query and only while no phone tool can work here: why, and the two ways to link one. */
const phoneHint = (query: string, usable: readonly ToolSpec[]): string => (PHONE_WORDS.test(query) && !usable.some((spec) => spec.name.startsWith('phone.'))
  ? PHONE_LINKED.why('phone.*')
  : '');

function families(specs: readonly ToolSpec[]): string {
  const counts = new Map<string, number>();
  for (const spec of specs) { const family = spec.name.split('.')[0]; counts.set(family, (counts.get(family) ?? 0) + 1); }
  return [...counts].map(([family, count]) => (count > 1 ? `${family}.* (${count})` : [...specs].find((spec) => spec.name.split('.')[0] === family)!.name)).join(', ');
}

/** What a family holds, in a few words, where its name alone does not say it (tools.find's description). */
const FAMILY_WORDS: Readonly<Record<string, string>> = {
  accounts: 'model accounts', agents: 'colleagues, split parts', app: 'this app', apps: 'connected services', browser: 'web pages',
  call: 'live voice', cloud: 'whole jobs on a cloud machine', computer: "a PC's screen, mouse and keyboard", devices: 'linked PCs', folders: 'folders kept alike on linked PCs',
  library: 'shared skills', media: 'pictures, sound, video', phone: 'Android phones', ui: 'rich answers',
};

/** The families of `specs`, sorted, each with its words: "accounts (model accounts), calendar, …". */
export function familyList(specs: readonly ToolSpec[]): string {
  const names = [...new Set(specs.map((spec) => spec.name.split('.')[0]))].sort();
  return names.map((family) => (Object.hasOwn(FAMILY_WORDS, family) ? `${family} (${FAMILY_WORDS[family]})` : family)).join(', ');
}

const FIND_HEAD = 'Finds tools by the words of a job, or returns a family or exact names with full arguments.';
const FIND_TAIL = "A family's name returns all its tools with their arguments. What a connected app or mailbox brings (app.<id>.…, e.g. a mailbox's search, read and send) is found here too, by the words of the job. tools.call runs any of them.";

/**
 * CEO 14.12.2026 ("a few tools that really work, not 100 functions"): the prompt names no tool beyond the direct ones;
 * tools.find's own description names the families it reaches here (`more`: what lies beyond the direct offer, core-sets.ts
 * beyondOffer) and, for a known engine, how it writes a tool's name. Without `more` (its registered text) it names none.
 */
export function findDescription(more?: readonly ToolSpec[], engine?: string): string {
  const list = more?.length ? ` in these families: ${familyList(more)}` : '';
  return [FIND_HEAD, `My list holds what most turns need; everything else is here${list}.`, FIND_TAIL, ...(engine ? [howToCall(engine)] : [])].join(' ');
}

/**
 * How a tool name is called on this engine (live 17.11.2026: 24 calls used the dotted name itself – `web__fetch`,
 * `tools__find`). Every engine gets our names with each dot as two underscores; Claude Code sees them under
 * `mcp__workforce__` as well (engines/claude/transcript.ts hubWireName). `engine`: the calling engine's id.
 */
export function howToCall(engine?: string): string {
  const hub = engine === CLAUDE_ENGINE;
  const own = hub
    ? `${HUB_PREFIX} plus the name with each dot as two underscores (web.fetch is ${HUB_PREFIX}web__fetch)`
    : 'the name with each dot as two underscores (web.fetch is web__fetch)';
  return `A tool's name is written with dots here; my engine's own name for it is ${own}.`;
}

/** A query that is exactly a family's name ("phone", "phone.*"): its tools here, a connected app's own left to the words of the job. */
function familyAsked(query: string, usable: readonly ToolSpec[]): ToolSpec[] {
  const family = query.trim().toLowerCase().replace(/\.\*?$/, '');
  if (!/^[a-z_]+$/.test(family)) return [];
  return usable.filter((spec) => spec.name.split('.')[0] === family && !appTool(spec.name));
}

/** How a hit is run; an agent of another company names this one again (22.12.2026). */
const runsWith = (ctx: ToolContext, name: string): string => `tools.call {"name": ${name}, "args": {…}${ctx.fromCompany === undefined ? '' : ', "company": …'}}`;

/** A tool's whole entry: its description, its arguments and how I call it. */
const fullEntry = (ctx: ToolContext, spec: ToolSpec, direct: ReadonlySet<string>): string => [`${spec.name} – ${spec.description}`, `Arguments: ${JSON.stringify(spec.inputSchema)}`,
  direct.has(spec.name) ? 'It is in my list: I call it directly.' : `I run it with ${runsWith(ctx, `"${spec.name}"`)}.`].join('\n');

const find = defineTool<{ query: string; limit?: number }>({
  name: FIND_TOOL,
  description: findDescription(),
  offered: findDescription,
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string', minLength: 1, maxLength: 300, description: 'A job in a few words, a family, or tool names separated by spaces.' }, limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT } },
    required: ['query'], additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: (args) => internal(`Find tools for "${clip(args.query, 60)}"`),
  async run(args, ctx) {
    const mode = modeOf(ctx);
    const usable = usableSpecs(ctx, mode);
    if (!mode || !usable) return failure('My tools cannot be listed right now.');
    const direct = ctx.fromCompany === undefined ? directNames(ctx, mode) : new Set<string>(); // another company's agent has none of these in its own list
    const family = familyAsked(args.query, usable);
    if (family.length) return text(family.map((spec) => fullEntry(ctx, spec, direct)).join('\n\n'));
    // Exact names share one lookup; mixed prose or an unknown name still gets ranked suggestions.
    const names = [...new Set(args.query.trim().split(/[\s,]+/).map((name) => listedName(ctx, normalizeName(name))))];
    if (names.every((name) => registered(ctx, name) || usable.some((spec) => spec.name === name))) {
      return text(names.slice(0, args.limit ?? DEFAULT_LIMIT).map((name) => {
        const exact = META_TOOLS.includes(name) ? ctx.services.tools.get(name) : usable.find((spec) => spec.name === name);
        if (!exact) return cannotWork(name, ctx.services.tools.get(name));
        return fullEntry(ctx, { name, description: exact.description, inputSchema: exact.inputSchema }, direct);
      }).join('\n'));
    }
    const found = rankTools(usable, args.query, args.limit ?? DEFAULT_LIMIT);
    const hints = ctx.fromCompany === undefined ? [mailHint(args.query, usable), phoneHint(args.query, usable)] : []; // they say how my own agents set one up
    if (!found.length) return text([`Nothing fits "${clip(args.query, 80)}". I can use these here: ${families(usable)}. Ask with other words or a tool name.`, ...hints].filter(Boolean).join('\n'));
    const lines = found.map((spec, index) => {
      const head = `- ${spec.name}${direct.has(spec.name) ? ' (in my list)' : ''}:`;
      const schema = JSON.stringify(spec.inputSchema);
      if (index === 0) return `${head} ${spec.description}\n  Arguments: ${schema}`;
      return `${head} ${purpose(spec.description)} Arguments: ${schema.length <= SMALL_SCHEMA ? schema : `${compactArgs(spec.inputSchema)} (* = required; its name as query gives the schema)`}`;
    });
    return text([`Tools for "${clip(args.query, 80)}", best first – ${runsWith(ctx, '…')} runs one:`, ...lines, ...hints].filter(Boolean).join('\n'));
  },
});

const CALL_DESCRIPTION = 'Runs a tool outside my list by name, with its arguments in args. For an old or near name the answer names the tool it ran.';

/** The two workers are large schemas. Offer the short call itself where each is reachable but not already direct. */
function callDescription(more: readonly ToolSpec[] = []): string {
  const jobs = [];
  if (more.some((tool) => tool.name === 'browser.moonwalk')) jobs.push('browser.moonwalk in an open PC tab');
  if (more.some((tool) => tool.name === 'phone.moonwalk')) jobs.push('phone.moonwalk in a linked phone app');
  if (!jobs.length) return CALL_DESCRIPTION;
  return CALL_DESCRIPTION + ' For several clicks or taps, or whenever asked to use Moonwalk, I give the whole job in one call: '
    + jobs.join(' or ') + ', args: {job: "goal and where to stop"}. No sign-in, uploads or irreversible steps. A single click can go direct unless they asked for Moonwalk.';
}

const call = defineTool<{ name: string; args?: Record<string, unknown>; company?: string }>({
  name: CALL_TOOL,
  description: CALL_DESCRIPTION,
  offered: callDescription,
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 120 }, args: { type: 'object' },
      [COMPANY_ARG]: { type: 'string', minLength: 1, maxLength: 120, description: 'Another company on this PC, by its name as companies.list gives it.' },
    },
    required: ['name'], additionalProperties: false,
  },
  category: 'read', // never judged itself: the registry runs the target under its own category
  needs: {},
  describe: (args) => internal(`Run ${clip(String(args.name), 60)}`),
  // The registry unwraps tools.call before it would get here; a direct run takes the same path.
  async run(args, ctx) {
    const { services, ...base } = ctx;
    return services.tools.call(CALL_TOOL, args, base, ctx.callId ?? '');
  },
});

export const metaTools: ToolDef[] = [find, call, ...companyTools]; // B-075: companies.list names tools.call's companies
