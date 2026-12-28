// Settings for agents: settings.open shows a Settings page as what it is – the file behind it, every key with its value and
// meaning, every command with its params – and settings.change sets keys or runs one of those commands. Both go through the
// same RPC methods as the pages the person sees, as the calling agent, so what asks or refuses there asks or refuses here
// (security/rpc-guard.ts). `device` names another PC (tools/placement.ts), `screen` a phone or browser of it.
// The sources: which page has what – shared/model/settings-pages.ts; a key – schema.ts; a screen's own value –
// shared/model/screen-settings.ts; a command – the RPC table (rpc.methods).
// Reading is open, as settings.get is: an agent of a linked PC or of another company on this PC (a guest) reads this
// company's settings.json values too, also in Secure mode, where files.read of that file would ask. It holds no secret's text
// (provider keys are handles); changing and running stay gated for a guest as for anyone.
// Owns: the two tools and their words. Never: a setting's meaning, a permission, a value, or a secret's text: raw secrets
// are refused before the journal sees them and masked in what comes back.

import { join } from 'node:path';
import type { ClientScope } from '../../shared/api/protocol.ts';
import type { RpcMethodInfo } from '../../shared/api/methods-rpc.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SCREEN_KEYS, checkScreenValues, screenAllowed, screenDef, type ScreenAnswer, type ScreenKey, type ScreenValues } from '../../shared/model/screen-settings.ts';
import { PAGE_INFO, SETTINGS_PAGES, pageOfKey, pageOfMethod, type SettingsPage } from '../../shared/model/settings-pages.ts';
import type { Settings } from '../../shared/model/system.ts';
import { defineTool, internal } from '../tools/builtin/util.ts';
import { failure, localAgentId, text, type ToolContext, type ToolDef } from '../tools/types.ts';
import { defaultSettings } from './defaults.ts';
import { pcOf } from './read.ts';
import { SECTIONS, defaultOf, isPlain, keyDef, sectionDef, type KeyDef, type PcDefaults, type Plain } from './schema.ts';
import { commentOf, oneLine } from './schema-text.ts';

/** The part of the RPC server these tools use. */
export interface SettingsCalls {
  call(method: string, params: unknown, scope: ClientScope, signal?: AbortSignal): Promise<unknown>;
}

interface OpenArgs { page?: SettingsPage; screen?: number }
interface ChangeArgs { set?: Plain; call?: { method: string; params?: Plain }; screen?: number }

const SCREEN = 'screen.';
const HANDLE = /^(?:Bearer |Basic )?secret:\/\/\S+$/;
const SECRET_NAME = /(?:password|passphrase|token|secret|api_?key|private_?key|authorization)$/i;
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
/** Commands an agent runs with a tool of its own: their params are a secret's text, or (devices.list) the method is the person's view. */
const OTHER_TOOL: Readonly<Record<string, string>> = {
  'secrets.save': 'secrets.save', 'secrets.saveGroup': 'secrets.save', 'secrets.capture': 'secrets.save', 'secrets.import': 'secrets.import', 'secrets.export': 'secrets.export',
  'calendar.addCaldav': 'calendar.connect', 'calendar.addIcs': 'calendar.connect', 'accounts.loginCode': 'accounts.sign_in', 'accounts.loginReturn': 'accounts.sign_in', 'accounts.cancelLogin': 'accounts.sign_in',
  'devices.list': 'devices.list', 'devices.revoke': 'devices.remove', 'spaces.save': 'spaces.save',
  // 2.1.82: joins go through the tools that hold the code check, the account-phone scope and the Trust gate
  'remote.decide': 'devices.decide', 'remote.connect': 'devices.connect', 'remote.state': 'devices.requests',
};

const SCREEN_PROPERTY = { type: 'integer', minimum: 1, description: 'A phone\'s or browser\'s number (devices.list), for its own text sizes and phone audio ("Hey Autark" is set in the bubble on the phone). Default the PC\'s window.' } as const;

export function settingsTools(rpc: SettingsCalls): ToolDef[] {
  /** The calling agent's session; an agent that is not this company's own in its own turn is a guest. */
  const as = (ctx: ToolContext) => {
    const scope: ClientScope = { kind: 'owner', agentId: ctx.agent.id, ...(localAgentId(ctx) ? {} : { guest: true, agentName: ctx.agent.name }) };
    return <T>(method: string, params: unknown): Promise<T> => rpc.call(method, params, scope, ctx.signal) as Promise<T>;
  };

  const open = defineTool<OpenArgs>({
    name: 'settings.open',
    description: 'Opens a Settings page: its file, every setting with its value and meaning, every command. Without page I get the list of pages. settings.change changes what I find there.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { page: { type: 'string', enum: [...SETTINGS_PAGES] }, screen: { ...SCREEN_PROPERTY } },
    },
    category: 'read', needs: {}, remote: true,
    describe: (args) => internal(args.page || args.screen ? `Open Settings › ${PAGE_INFO[args.page ?? 'general'].title}` : 'List the Settings pages', 'settings'),
    async run(args, ctx) {
      const page = args.page ?? (args.screen === undefined ? undefined : 'general');
      if (!page) return text(SETTINGS_PAGES.map((id) => `${id} – ${PAGE_INFO[id].title}: ${PAGE_INFO[id].about}. File: ${fileOf(id, ctx)}`).join('\n'));
      const info = PAGE_INFO[page];
      if (args.screen !== undefined && !info.screen) return failure(`Settings › ${info.title} holds nothing a phone or browser keeps for itself; that is page general. Without screen I get this page.`);
      const call = as(ctx);
      const lines = [`Settings › ${info.title}: ${info.about}.`, `File: ${fileOf(page, ctx)}`];
      const keys = keyLines(page, await call<Settings>('settings.get', {}));
      if (info.screen) {
        const screen = await call<{ screen: string } & ScreenAnswer>('screen.settings', { screen: args.screen ?? null });
        lines.push('', `Kept by ${screen.screen} for itself:`, ...SCREEN_KEYS.map((key) => screenLine(key, screen.values)));
      }
      if (keys.length) lines.push('', 'Settings – settings.change {set: {"<key>": value}}, null = the default:', ...keys);
      const known = (await call<{ methods: RpcMethodInfo[] }>('rpc.methods', {})).methods;
      const commands = info.methods.filter((name) => name !== 'screen.settings').flatMap((name) => commandLine(known.find((one) => one.name === name)));
      if (commands.length) lines.push('', 'Commands – settings.change {call: {method, params}}:', ...commands);
      return text(lines.join('\n'));
    },
  });

  const change = defineTool<ChangeArgs>({
    name: 'settings.change',
    description: 'Changes settings, or runs one command of a Settings page, as settings.open shows them. It answers with the values as they are afterwards. Secrets go in as secret:// handles.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        set: { type: 'object', minProperties: 1, description: 'Keys as settings.open shows them, e.g. {"preferences.theme": "dark", "screen.textPx": 16}.' },
        call: {
          type: 'object', required: ['method'], additionalProperties: false, description: 'One command instead of `set`.',
          properties: { method: { type: 'string', minLength: 1, maxLength: 80 }, params: { type: 'object' } },
        },
        screen: { ...SCREEN_PROPERTY },
      },
    },
    category: 'write_system', needs: {}, remote: true, hideArgs: ['set', 'call'],
    describe: (args) => {
      const plan = planOf(args);
      return internal('method' in plan
        ? `Run ${plan.method}${Object.keys(plan.params).length ? ` (${Object.keys(plan.params).join(', ')})` : ''}`
        : `Change ${[...plan.paths, ...Object.keys(plan.screen ?? {}).map((key) => SCREEN + key)].join(', ')}`, 'settings');
    },
    async run(args, ctx) {
      const plan = planOf(args);
      const call = as(ctx);
      if ('method' in plan) return text(`${plan.method}: ${JSON.stringify(masked(await call(plan.method, plan.params))) ?? 'done'}`);
      const lines: string[] = [];
      if (plan.paths.length) {
        await call('settings.update', plan.patch);
        const now = await call<Settings>('settings.get', {});
        lines.push(...plan.paths.map((path) => changedLine(path, args.set![path], valueOf(now, path))));
      }
      if (plan.screen) {
        let done: { screen: string } & ScreenAnswer;
        try { done = await call('screen.settings', { screen: args.screen ?? null, set: plan.screen }); } catch (error) {
          if (!lines.length) throw error;
          return failure([...lines, `The screen's own settings (${Object.keys(plan.screen).join(', ')}): ${(error as Error).message}`].join('\n'));
        }
        lines.push(`On ${done.screen}:`, ...Object.keys(plan.screen).map((key) => changedLine(SCREEN + key, args.set![SCREEN + key], done.values[key as ScreenKey])));
        if (done.problems?.length) return failure([...lines, ...done.problems].join('\n'));
      }
      return text(lines.join('\n'));
    },
  });
  return [open, change];
}

// ---------------------------------------------------------------- what a page shows

function fileOf(page: SettingsPage, ctx: ToolContext): string {
  const { path, base } = PAGE_INFO[page].file;
  return join(base === 'workspace' ? ctx.services.paths.workspace : ctx.services.paths.data, path);
}

const pcDefaults = (): PcDefaults => pcOf(defaultSettings());

/** Every key of the page with its value and what schema.ts says of it. */
function keyLines(page: SettingsPage, settings: Settings): string[] {
  const pc = pcDefaults();
  const out: string[] = [];
  for (const section of SECTIONS) {
    const value = (settings as unknown as Plain)[section.key];
    const values = isPlain(value) ? value : {};
    if (section.free && pageOfKey(section.key) === page) {
      out.push(`${section.key}.<id>: ${[section.title, ...(section.notes ?? [])].join('. ')}`, ...Object.entries(values).map(([id, entry]) => `${section.key}.${id} = ${oneLine(masked(entry, `${section.key}.${id}`))}`));
    }
    for (const def of section.keys) {
      const path = `${section.key}.${def.key}`;
      if (pageOfKey(path) === page) out.push(...linesOf(path, def, values[def.key], pc, path));
    }
  }
  return out;
}

function linesOf(path: string, def: KeyDef, value: unknown, pc: PcDefaults, top?: string): string[] {
  const comment = commentOf(def, pc, top);
  if (!def.keys) return [`${path} = ${oneLine(value ?? defaultOf(def, pc) ?? null)} – ${comment}`];
  const inner = isPlain(value) ? value : {};
  return [`${path}: ${comment}`, ...def.keys.flatMap((one) => linesOf(`${path}.${one.key}`, one, inner[one.key], pc))];
}

function screenLine(key: ScreenKey, values: ScreenValues): string {
  const def = screenDef(key);
  const value = values[key];
  return `${SCREEN}${key} = ${value === undefined ? 'not there (only in Autark\'s Android app)' : oneLine(value)} – ${def.title}: ${def.about}. ${screenAllowed(key)}.${def.default === undefined ? '' : ` Default: ${def.default}`}`;
}

/** One command with its params, what it does and who may call it. */
function commandLine(method: RpcMethodInfo | undefined): string[] {
  if (!method || method.agent === 'none') return [];
  const schema = method.params as Plain | undefined;
  const required = Array.isArray(schema?.required) ? schema.required : [];
  const params = isPlain(schema?.properties) ? Object.entries(schema.properties).map(([name, def]) => `${name}${required.includes(name) ? '' : '?'}: ${typeWords(def)}`) : [];
  const other = OTHER_TOOL[method.name];
  const who = other ? `with the tool ${other}`
    : method.agent === 'person' ? 'the person\'s own step in every mode'
      : method.agent === 'person-secure' ? 'the person\'s own step in Secure mode'
        : method.agent === 'open' || method.agent === 'depends' ? '' : 'asks the person in Secure mode';
  const about = typeof schema?.description === 'string' ? schema.description : '';
  return [[`${method.name}(${params.join(', ')})`, about, who && `[${who}]`].filter(Boolean).join(' ')];
}

function typeWords(def: unknown): string {
  if (!isPlain(def)) return 'any';
  if (Array.isArray(def.enum)) return def.enum.map((one) => oneLine(one)).join(' | ');
  const types = (Array.isArray(def.type) ? def.type : [def.type]).filter((one) => typeof one === 'string' && one !== 'null');
  return types.join(' | ') || 'any';
}

// ---------------------------------------------------------------- what a change means

type Plan = { method: string; params: Plain } | { paths: string[]; patch: Plain; screen?: ScreenValues };

const bad = (message: string): WorkforceError => new WorkforceError('bad_request', message);

/** What the call asks for, checked before anything runs or is journaled; throws what is wrong with it. */
function planOf(args: ChangeArgs): Plan {
  if ((args.set === undefined) === (args.call === undefined)) throw bad('Give either set or call.');
  if (args.call) {
    const { method, params = {} } = args.call;
    if (args.screen !== undefined) throw bad('screen goes with set: a command runs on the PC.');
    if (!pageOfMethod(method) || method === 'screen.settings') throw bad(`No Settings page has the command "${method}". settings.open shows each page's commands.`);
    if (OTHER_TOOL[method]) throw bad(`${method} runs with the tool ${OTHER_TOOL[method]}, not here.`);
    refuseRaw(params, '');
    return { method, params };
  }
  const set = args.set!;
  const paths: string[] = [];
  const patch: Plain = {};
  const screen: Plain = {};
  for (const [path, value] of Object.entries(set)) {
    if (path.startsWith(SCREEN)) { screen[path.slice(SCREEN.length)] = value ?? nullDefault(path); continue; }
    checkKey(path);
    refuseRaw(value, path);
    put(patch, path, value);
    paths.push(path);
  }
  const onScreen = Object.keys(screen).length > 0;
  if (!onScreen && args.screen !== undefined) throw bad(`A phone or browser keeps only ${SCREEN_KEYS.map((key) => SCREEN + key).join(', ')} for itself. The rest is set without screen.`);
  if (!onScreen) return { paths, patch };
  const checked = checkScreenValues(screen);
  if ('error' in checked) throw bad(checked.error);
  return { paths, patch, screen: checked.values };
}

/** A screen setting's default for null; the Android app's own switches have none. */
function nullDefault(path: string): number {
  const key = path.slice(SCREEN.length);
  const value = (SCREEN_KEYS as string[]).includes(key) ? screenDef(key as ScreenKey).default : undefined;
  if (value === undefined) throw bad(`${path} has no default: it takes true or false.`);
  return value;
}

/** The key exists as settings.open shows it. */
function checkKey(path: string): void {
  const parts = path.split('.');
  const section = sectionDef(parts[0]);
  const known = parts.every((part) => part && !UNSAFE.has(part)) && (section?.free ? parts.length >= 2 : keyDef(path) !== undefined);
  if (!known) throw bad(`There is no setting "${path}". settings.open shows each page's keys, e.g. "preferences.theme".`);
}

function put(patch: Plain, path: string, value: unknown): void {
  const parts = path.split('.');
  const last = parts.pop()!;
  let at = patch;
  for (const part of parts) {
    const next = at[part] ?? (at[part] = {});
    if (!isPlain(next)) throw bad(`"${path}" and a key above it are both in set.`);
    at = next;
  }
  if (Object.hasOwn(at, last)) throw bad(`"${path}" and a key below it are both in set.`);
  at[last] = value;
}

/** The one rule for both ways (refuseRaw in, masked out): the field at this path holds a secret's text unless it is a handle.
 *  By its name: a secret word at its end, an environment name ending in _KEY (STRIPE_KEY), or a provider's key. */
function rawSecret(path: string, value: unknown): boolean {
  const name = path.slice(path.lastIndexOf('.') + 1);
  const secret = SECRET_NAME.test(name) || /_KEY$/.test(name) || (name === 'key' && path.startsWith('providers.'));
  return secret && typeof value === 'string' && value !== '' && !HANDLE.test(value);
}

/** Throws when a field that holds a secret has its text instead of its handle. */
function refuseRaw(value: unknown, path: string): void {
  if (rawSecret(path, value)) throw bad(`${path.slice(path.lastIndexOf('.') + 1)} takes a secret:// handle, never the secret itself: the tool secrets.save keeps it and gives the handle.`);
  if (Array.isArray(value)) value.forEach((item) => refuseRaw(item, path));
  else if (isPlain(value)) for (const [key, item] of Object.entries(value)) refuseRaw(item, path ? `${path}.${key}` : key);
}

/** An answer without the text of a secret. */
function masked(value: unknown, path = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => masked(item, path));
  if (!isPlain(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const at = path ? `${path}.${key}` : key;
    return [key, rawSecret(at, item) ? '(hidden)' : masked(item, at)];
  }));
}

/** The value at a key now, its default when nothing is set. */
function valueOf(settings: Settings, path: string): unknown {
  let at: unknown = settings;
  for (const part of path.split('.')) at = isPlain(at) ? at[part] : undefined;
  if (at !== undefined) return at;
  const def = keyDef(path);
  return def ? defaultOf(def, pcDefaults()) : undefined;
}

function changedLine(path: string, asked: unknown, now: unknown): string {
  const value = oneLine(masked(now, path) ?? null);
  return asked === null ? `${path} = ${value} (the default)` : `${path} = ${value}${isPlain(asked) || value === oneLine(asked) ? '' : ` (asked for ${oneLine(asked)})`}`;
}
