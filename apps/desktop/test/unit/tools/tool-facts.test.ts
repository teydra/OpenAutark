// Einfach-Runde 2, point 12 (30.11.2026): a tool's facts live on the tool. This table pins, for every registered tool,
// what the rest of the runtime reads from it: the security gate's needs for a call with every argument and for one with
// none (switch, file, app, site, fingerprint – tool-gate.ts needsOf / needFingerprint), the Secure-mode refusal of a step
// that is the person's own, the arguments the journal hides and the ones the leak guard leaves for the vault, the modes and
// engines that hold it directly (core-sets.ts) and where it is not offered (a phone not linked, Secure mode, a mode it
// does not work in). tool-facts.table.json was generated from the code before point 12 (round branch 292e1ac1), when
// these facts still stood in name lists; the moved facts must give the same table.
// A tool added or a declaration changed on purpose: UPDATE_TOOL_FACTS=1 node --test test/unit/tools/tool-facts.test.ts
// rewrites the table – its diff shows what changed for the gate, the journal and the offer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { addMine } from '../../../src/runtime/person/join-tool.ts';
import { loadMine } from '../../../src/runtime/person/load-tool.ts';
import { clipboardRead } from '../../../src/runtime/clipboard/tool.ts';
import { removeMine } from '../../../src/runtime/person/remove-tool.ts';
import { signInTool } from '../../../src/runtime/computer/signin.ts';
import { settingsTools } from '../../../src/runtime/settings/pages-tool.ts';
import { coreNames } from '../../../src/runtime/tools/core-sets.ts';
import { hiddenArgs } from '../../../src/runtime/tools/journal.ts';
import { needFingerprint, needsOf, type Need } from '../../../src/runtime/security/tool-gate.ts';
import { DEVICE_ARG, type ActionDescription, type ToolContext, type ToolDef } from '../../../src/runtime/tools/types.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';

const TABLE = path.resolve('test/unit/tools/tool-facts.table.json');
const HOME = '/home-fixed';
const stub = new Proxy({}, { get: () => () => undefined }) as never;
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Every tool the app registers from its own code (a connected app's tools come and go with the app: appNeeds). */
function allTools(): ToolDef[] {
  return [
    ...builtinTools(), ...deviceTools({ computer: stub, browser: stub, phone: stub, link: stub, removal: stub }),
    signInTool(stub), ...settingsTools(stub), addMine(), removeMine(), loadMine(), clipboardRead(),
  ];
}

/** The journal's hidden arguments and the leak guard's vault arguments, as the code of the day reads them. */
const hiddenOf = (tool: ToolDef): readonly string[] => hiddenArgs(tool) ?? [];
const vaultOf = (tool: ToolDef): readonly string[] => tool.vaultArgs ?? [];

/** A value for every argument the schema declares (a URL where one is meant, a path-like text else). */
function sample(key: string, prop: Record<string, unknown>): unknown {
  if (Array.isArray(prop.enum) && prop.enum.length) return prop.enum[0];
  if (Object.hasOwn(prop, 'const')) return prop.const;
  const type = Array.isArray(prop.type) ? prop.type[0] : prop.type;
  if (type === 'integer' || type === 'number') return typeof prop.minimum === 'number' ? prop.minimum : 1;
  if (type === 'boolean') return true;
  if (type === 'array') return [isRecord(prop.items) ? sample(key, prop.items) : `/data/${key}`];
  if (type === 'object') return {};
  return /^(url|uri|href|link)$/.test(key) ? 'https://example.com/page' : `/data/${key}`;
}

function fullArgs(tool: ToolDef): Record<string, unknown> {
  const props = isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
  return Object.fromEntries(Object.entries(props).filter(([key]) => key !== DEVICE_ARG).map(([key, prop]) => [key, sample(key, isRecord(prop) ? prop : {})]));
}

/** A path as the same text on every OS (a drive letter and backslashes from path.resolve go). */
const norm = (value: string): string => value.replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/)/, '');

function gateLines(tool: ToolDef, args: Record<string, unknown>): string[] {
  const ctx = { agent: agent('ag_tab', 'Tab'), runId: 'run_tab', mode: 'general', deviceId: 'pc_self', services: stub, signal: new AbortController().signal, status: () => undefined } as unknown as ToolContext;
  let action: ActionDescription = { summary: tool.name, external: false };
  try { if (tool.describe) action = tool.describe(args, ctx); } catch { /* the name, as the gate does */ }
  const needs = needsOf(tool, args, action, { agentId: 'ag_tab', deviceId: 'pc_self', skill: () => undefined, data: '/data-dir' });
  return needs.map((raw) => {
    const need: Need = raw.path === undefined ? raw : { ...raw, path: norm(raw.path) };
    const about = [need.path && `path=${need.path}`, need.app && `app=${need.app}`, need.site && `site=${need.site}`, need.web && `web=${need.web}`].filter(Boolean).join(' ');
    return `${need.capability}${about ? ` ${about}` : ''} fp=${needFingerprint(tool, need, args)}`;
  });
}

interface Facts { gate: string[]; gateEmpty: string[]; personal?: string; hidden: readonly string[]; vault: readonly string[]; core: string[]; notOffered: string[] }

function table(): Record<string, Facts> {
  const home = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = HOME; process.env.USERPROFILE = HOME; // os.homedir(): a search without a folder, the default export file
  try {
    let phone = false;
    let trust = false;
    const services = {
      org: { list: () => [], get: () => undefined }, log: { debug() {}, info() {}, warn() {}, error() {} },
      phones: { adbInstalled: () => phone }, devices: { list: () => [], self: () => ({ id: 'pc_self' }) }, db: stub,
      security: { current: () => ({ mode: trust ? 'trust' : 'secure' }) },
    } as unknown as RuntimeServices;
    const registry = new Registry({ services: () => services });
    for (const tool of allTools()) registry.register(tool);
    const library = new ModeLibrary({ resources: path.resolve('resources'), clock: new ManualClock() });
    const modes: ModeInfo[] = [...library.list().map((mode) => library.get(mode.key)), { ...library.get('general'), key: 'saved-all', tools: ['*'] }, { ...library.get('general'), key: 'saved-hands', tools: ['browser.*', 'computer.*', 'media.*'] }];
    const offered = new Map<string, Set<string>>();
    for (const mode of modes) for (const p of [false, true]) for (const t of [false, true]) {
      phone = p; trust = t;
      offered.set(`${mode.key}${p ? '+phone' : ''}${t ? '+trust' : ''}`, new Set(registry.specsFor(agent('ag_tab', 'Tab', { mode: mode.key }), mode).map((spec) => spec.name)));
    }
    const coreKeys = modes.flatMap((mode) => [{ key: mode.key, names: coreNames(mode) }, { key: `${mode.key}/bare`, names: coreNames(mode, { ownTools: false }) }]);
    return Object.fromEntries(registry.all().map((tool): [string, Facts] => {
      const core = coreKeys.filter((entry) => entry.names.has(tool.name)).map((entry) => entry.key);
      const personal = tool.needs?.personal?.('Kim');
      return [tool.name, {
        gate: gateLines(tool, fullArgs(tool)), gateEmpty: gateLines(tool, {}), ...(personal ? { personal } : {}),
        hidden: hiddenOf(tool), vault: vaultOf(tool),
        core: core.length === coreKeys.length ? ['*'] : core,
        notOffered: [...offered].filter(([, names]) => !names.has(tool.name)).map(([key]) => key),
      }];
    }));
  } finally {
    for (const [key, value] of Object.entries(home)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
}

const write = (facts: Record<string, Facts>): string => `{\n${Object.entries(facts).map(([name, entry]) => `  ${JSON.stringify(name)}: ${JSON.stringify(entry)}`).join(',\n')}\n}\n`;

test('every registered tool: the same gate needs, hidden and vault arguments, core sets and offer as the table', () => {
  const now = table();
  if (process.env.UPDATE_TOOL_FACTS === '1') { writeFileSync(TABLE, write(now)); return; }
  const pinned = JSON.parse(readFileSync(TABLE, 'utf8')) as Record<string, Facts>;
  const regenerate = 'a change on purpose: UPDATE_TOOL_FACTS=1 node --test test/unit/tools/tool-facts.test.ts, then read the diff';
  assert.deepEqual(Object.keys(now), Object.keys(pinned), `the registered tools (${regenerate})`);
  for (const [name, facts] of Object.entries(now)) assert.deepEqual(facts, pinned[name], `${name} (${regenerate})`);
});

test('the journal hides what goes into the vault: a vault argument is always a hidden one', () => {
  for (const tool of allTools()) for (const key of tool.vaultArgs ?? []) assert.ok(hiddenOf(tool).includes(key), `${tool.name}.${key}`);
});
