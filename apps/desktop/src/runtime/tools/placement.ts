// Where a tool call runs: remote tools (computer, browser, phone, shell, files.read/list) get the optional `device`
// argument; without it they run on the agent's home device (its deviceId; none = this PC). identity-sync P4 (30.11.2026):
// `device` is a PC's number as the legend and devices.list say it (`device: 3`) – a number check, no names, no 'this' (this
// device's number is in the legend); a forwarded call's journal text names that PC. B-080: the home takes a call
// only when this PC forwards to it – one of my own linked PCs, or an employee's PC (it runs its employer's calls,
// devices/sync/home.ts) – else the call runs on this PC: a removed, half-paired or unknown home, or a PC this PC
// joined as an employee (that PC turns an employee's calls away), leaves "default = this PC" true for every agent
// whose turns run here.
// A phone tool (`onPhone`) takes the phone in the same argument, by its number or its ADB serial: the call runs on the PC
// that holds it (phone/linked.ts holdingPc) and carries it as `serial`. `device` with a PC's number, and `serial` with or
// without a PC beside it, mean what they always did.
// B-075 (owner 04.11.2026: an agent could not reach "Company 2"): any call may carry `company` – another company on this
// PC by its name from companies.list (tools.call declares it beside the target's arguments; no tool schema
// grows) – and then runs in that company's runtime (registry.ts forwards it, its effect journaled as external; it refuses
// there where the person is an employee: builtin/companies.ts). None goes out from a company where the person is an
// employee (22.12.2026, seatRefusal): what came back would stand in that firm's chats and journal. No call runs on a
// device whose switch "Agents may work on this device" is off – another PC or this one, a call a linked PC forwards
// here too (devices/comm-only.ts).
// 22.12.2026 (live: a mailbox connected in the person's other company answered "Unknown tool" from here): which tools that
// company has is its own to say. A tool only it can describe goes there as a stand-in (toolElsewhere), judged here as a
// step that writes and reaches outside.
// Owns: these rules and texts. Never: runs a tool, forwards a call to a revoked, unknown or non-PC device, or names a
// company that is not among this PC's companies of the same user (root/local-users.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { ActionDescription, JsonSchema, ToolContext, ToolDef } from './types.ts';
import { DEVICE_ARG, DEVICE_PROPERTY, PHONE_PROPERTY } from './types.ts';
import { appTool } from './core-sets.ts';
import { appNeeds } from '../security/needs.ts';
import { companyFolder } from '../root/companies.ts';
import { companiesOfUser } from '../root/local-users.ts';
import { companiesNamed, companyNames, withNote, type CompanyEntry } from '../../shared/model/companies.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { isSeat } from '../devices/sync/home.ts';
import { toolRefusal } from '../devices/comm-only.ts';
import { relayPhone } from '../devices/rendezvous/phone.ts';
import { holdingPc } from '../phone/linked.ts';

/** A PC a call runs on. `id` is undefined only for this PC while its own id is unknown. */
export interface DeviceTarget { id?: string; name: string; self: boolean }

/** Where a call runs, with the arguments its tool sees; `target` only for another PC. */
type Placed = { input: Record<string, unknown>; target?: DeviceTarget } | { error: string };

/** Remote tools get the optional `device` argument; returns a copy, the definition stays unchanged. A tool may word its
 *  own (phone.status: without a phone it lists them), never shape it. */
export function withDeviceArg(tool: ToolDef): ToolDef {
  if (!tool.remote) return tool;
  const properties = isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
  const own = properties[DEVICE_ARG];
  if (own !== undefined && !(isRecord(own) && Object.keys(own).join() === 'description')) throw new Error(`Remote tool ${tool.name} must not define its own "${DEVICE_ARG}" argument.`);
  const device = { ...(tool.onPhone ? PHONE_PROPERTY : DEVICE_PROPERTY), ...(own as object | undefined) };
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...properties, [DEVICE_ARG]: device } } };
}

/** What a call may give: a phone tool also takes the phone as `serial` (its field until 0.3.70) or `phone`; no schema shows them. */
export function takenSchema(tool: ToolDef): JsonSchema {
  if (!tool.onPhone) return tool.inputSchema;
  const properties = isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
  return { ...tool.inputSchema, properties: { ...properties, serial: PHONE_PROPERTY, phone: PHONE_PROPERTY } };
}

/**
 * Resolves a `device` value – a PC's number (identity-sync §3.1) – against devices.list: a number check. Anything else, an
 * unknown or removed number and a phone's or browser's number are errors that name the PCs by number.
 */
export function resolveDevice(services: RuntimeServices, value: unknown): DeviceTarget | { error: string } {
  const self = safe(() => services.devices.self());
  const devices: Device[] = safe(() => services.devices.list()) ?? [];
  const pcs = devices.filter((device) => device.kind === 'pc' && device.status !== 'revoked' && device.n !== undefined)
    .map((device) => `${device.n} ${device.name}${device.self || device.id === self?.id ? ' (this one)' : ''}`);
  const which = pcs.length ? ` PCs: ${pcs.join(', ')}.` : '';
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return { error: `device takes a PC's number, as devices.list shows it.${which}` };
  const device = devices.find((entry) => entry.n === value);
  const listed = device ? undefined : safe(() => services.numbers?.device(value)); // a removed device is no longer in devices.list
  if (device?.status === 'revoked' || listed?.removedAt !== undefined) {
    return { error: `${device?.name ?? listed?.name} (${value}) was removed, so it cannot run tools any more. Pick another PC from devices.list, or connect it again (Settings › Devices).` };
  }
  if (!device) return { error: `No device has the number ${value}.${which}` };
  if (device.kind !== 'pc') return { error: `${value} ${device.name} is a ${device.kind}, not a PC: this tool runs on PCs${device.kind === 'phone' ? ' (the phone.* tools take a phone’s number; settings.open and settings.change take its number as screen)' : ''}.` };
  return { id: device.id, name: device.name, self: device.self || device.id === self?.id };
}

/**
 * Where a tool runs: a remote tool's `device` argument (stripped from the input the tool sees) or the context's default
 * (the agent's home device); every other tool here. Sets ctx.deviceId; `target` is set only for another PC. Refused
 * when that device – another PC or this one – has agents off (devices/comm-only.ts names it).
 */
export function place(services: RuntimeServices, tool: ToolDef, args: Record<string, unknown>, ctx: ToolContext): Placed {
  const placed = placeOn(services, tool, args, ctx);
  if ('error' in placed) return placed;
  const refused = toolRefusal(services.db, placed.target?.id); // no target: this device
  return refused ? { error: refused } : placed;
}

function placeOn(services: RuntimeServices, tool: ToolDef, args: Record<string, unknown>, ctx: ToolContext): Placed {
  if (!tool.remote) return { input: args };
  if (tool.onPhone) return placePhone(services, args, ctx, tool.onPc);
  const { [DEVICE_ARG]: wanted, ...input } = args;
  if (!tool.here?.(input, ctx)) return placeOnPc(services, wanted, input, ctx);
  ctx.deviceId = safeSelfId(services);
  return { input };
}

type Home = Pick<ToolContext, 'deviceId'>;

/**
 * A phone tool's call: the phone it names goes to the tool as `serial`, and the call runs on the PC that holds that phone.
 * A PC's number as `device`, or beside `serial`, picks the PC; `serial` alone stays on the agent's home PC – both as before.
 * A tool with `onPc` refuses a PC's number in its own words.
 */
export function placePhone(services: RuntimeServices, args: Record<string, unknown>, ctx: Home, onPc?: ToolDef['onPc']): Placed {
  const { [DEVICE_ARG]: device, serial, phone, ...input } = args;
  if (serial !== undefined && phone !== undefined) return { error: `Name the phone once, as ${DEVICE_ARG}.` };
  const beside = serial ?? phone;
  const named = beside ?? device;
  const pc = beside === undefined ? undefined : device;
  if (named === undefined) return placeOnPc(services, undefined, input, ctx);
  const n = numberOf(named);
  if (n === undefined) {
    const withPhone = { ...input, serial: named };
    const holder = pc === undefined && serial === undefined ? holdingPc(services, String(named), homeOf(services, ctx)) : undefined;
    return holder ? placeAt(holder, withPhone, ctx) : placeOnPc(services, pc, withPhone, ctx);
  }
  const devices = safe(() => services.devices.list());
  const listed = devices?.find((entry) => entry.n === n);
  if (beside !== undefined && listed?.kind === 'pc') return { error: `${n} ${listed.name} is a PC, not a phone: phone.status lists the phones.` };
  if (onPc && listed?.kind === 'pc' && listed.status !== 'revoked') return { error: onPc(listed, devices ?? []) };
  if (listed?.kind !== 'phone' || listed.status === 'revoked') return placeOnPc(services, n, input, ctx); // a PC's number, or why it names none
  const withPhone = { ...input, serial: listed.id };
  if (pc !== undefined) return placeOnPc(services, pc, withPhone, ctx);
  const holder = holdingPc(services, listed.id, homeOf(services, ctx));
  if (holder) return placeAt(holder, withPhone, ctx);
  const linked = relayPhone(safe(() => new DevicesRepo(services.db).get(listed.id)));
  const why = linked ? 'is not connected: the Autark app there holds no link to a PC right now' : 'is not linked for phone use: the person links it with the Autark app';
  return { error: `${n} ${listed.name} ${why} (knowledge.open devices/phone-app). A phone on ADB goes by its serial from phone.status.` };
}

/** A device's number, also written as text ("4"); no ADB serial is that short. */
const numberOf = (value: unknown): number | undefined =>
  (typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,4}$/.test(value.trim()) ? Number(value) : undefined);

/** The PC a call without a `device` runs on: the agent's home while this PC forwards to it, else this one. */
const homeOf = (services: RuntimeServices, ctx: Home): string | undefined =>
  (ctx.deviceId && ctx.deviceId !== safeSelfId(services) ? forwardedHome(services, ctx.deviceId)?.id : undefined) ?? safeSelfId(services);

function placeAt(pc: DeviceTarget, input: Record<string, unknown>, ctx: Home): Placed {
  ctx.deviceId = pc.id;
  return pc.self ? { input } : { input, target: pc };
}

function placeOnPc(services: RuntimeServices, wanted: unknown, input: Record<string, unknown>, ctx: Home): Placed {
  if (wanted !== undefined) {
    const target = resolveDevice(services, wanted);
    if ('error' in target) return target;
    ctx.deviceId = target.id;
    return { input, target: target.self ? undefined : target };
  }
  if (!ctx.deviceId) ctx.deviceId = undefined; // '' never names a PC
  if (ctx.deviceId === undefined || ctx.deviceId === safeSelfId(services)) return { input };
  const home = forwardedHome(services, ctx.deviceId);
  if (!home) { ctx.deviceId = safeSelfId(services); return { input }; } // B-080: a home this PC does not forward to – the call runs here
  return { input, target: { id: home.id, name: home.name, self: false } };
}

/**
 * B-080: the agent's home device when this PC forwards calls to it – a linked PC (not removed, not half-paired) on one of
 * my own links or an employee's PC; undefined for an unknown home and for a PC this PC joined as an employee.
 */
export function forwardedHome(services: RuntimeServices, deviceId: string): Device | undefined {
  const known = safe(() => services.devices.list().find((device) => device.id === deviceId));
  if (!known || known.kind !== 'pc' || known.self || known.revokedAt || known.status === 'revoked' || known.status === 'pairing') return undefined;
  return safe(() => new DevicesRepo(services.db).get(deviceId))?.joinedAs === 'employee' ? undefined : known;
}

/** The journal names the PC a forwarded call runs on ("Click Save on Tower"). */
export function onPc(action: ActionDescription, target: DeviceTarget): ActionDescription {
  const resource = action.resource === undefined || action.resource === target.id ? target.name : action.resource;
  return { ...action, summary: `${action.summary} on ${target.name}`, resource };
}

/** B-075: the argument naming another company on this PC, on any call (registry.ts takes it off before validation). */
export const COMPANY_ARG = 'company';

/** Another company on this PC a call runs in: its id (null: the first one), its data folder, its name, the name of the company that
 *  sends the call, and `unknown`: what the asked name hears where no such company is (call-ends.ts, when that company says so). */
export interface CompanyTarget { id: string | null; dir: string; name: string; from: string; unknown: string }

const THIS_COMPANY = /^this(?: company| one)?$/i;

/** Companies as an error names them, this one marked. */
const shownNames = (companies: CompanyEntry[], names = companyNames(companies)): string[] =>
  names.map((name, i) => (!companies[i].current ? name : name === companies[i].label.trim() ? `${name} (this one)` : withNote(name, 'this one')));

/** What `shown` hears when none of these companies is called that. */
const unknownCompany = (companies: CompanyEntry[], shown: string): string => (companies.length < 2
  ? `There is no other company on this PC, so "${shown}" names none (companies.list).`
  : `No company on this PC is called "${shown}". Companies here: ${shownNames(companies).join(', ')}.`);

/**
 * Resolves a `company` value – 'this', or a company's name as companies.list gives it (shared/model/companies.ts
 * companiesNamed: case ignored; two of the same name by when each was made, "another …" for the one that is not this;
 * an old folder id still works, unadvertised) – against this PC's companies of the same user (root/local-users.ts): null
 * for this company, else the target. Unknown and ambiguous names are errors that list the names to pass – never a folder
 * (CEO 21.12.2026).
 */
function resolveCompany(services: RuntimeServices, value: string): CompanyTarget | null | { error: string } {
  const wanted = value.trim().toLowerCase();
  if (THIS_COMPANY.test(wanted)) return null;
  const app = safe(() => services.host.app);
  const companies = (app && safe(() => companiesOfUser(app))) || [];
  const names = companyNames(companies);
  const matches = companiesNamed(companies, value, names);
  const shown = value.trim().length > 60 ? `${value.trim().slice(0, 60)}…` : value.trim();
  if (!matches.length) return { error: unknownCompany(companies, shown) };
  if (matches.length > 1) {
    const listed = shownNames(companies, names);
    return { error: `Several companies on this PC are called "${shown}"; name one as companies.list does: ${matches.map((entry) => listed[companies.indexOf(entry)]).join(' or ')}.` };
  }
  const company = matches[0];
  const dir = app && companyFolder(app, company.id);
  if (company.current || !dir) return null;
  return {
    id: company.id, dir, name: names[companies.indexOf(company)], from: companies.find((entry) => entry.current)?.label ?? 'another company',
    unknown: unknownCompany(companies.filter((entry) => entry !== company), shown),
  };
}

/** Why nothing goes from this company to the person's other ones: they are an employee here, so what came back would be their employer's. Undefined where it may. */
export function seatRefusal(services: RuntimeServices): string | undefined {
  return isSeat(services.db) ? 'The person works in this company as an employee of another firm, so its chats and records are that firm\'s and nothing from here reaches the person\'s other companies: I work with what this company has, and what needs one of the others the person asks an agent there.' : undefined;
}

/**
 * Where a call runs among this PC's companies: `named` (tools.call's own `company`, apart from the target's arguments),
 * else a `company` in the arguments (stripped from the input; a tool with an own `company` argument keeps it as its own).
 * `target` is set for another company of this PC; this company, or none named, runs the call here. `tool` is undefined
 * for a name this company does not have: the other one may. From an employee's company every other name is refused, known or not.
 */
export function placeCompany(services: RuntimeServices, tool: ToolDef | undefined, args: unknown, named?: unknown): { input: unknown; target?: CompanyTarget } | { error: string } {
  let wanted = named;
  let input = args;
  if (named === undefined) {
    const own = tool !== undefined && isRecord(tool.inputSchema.properties) && Object.hasOwn(tool.inputSchema.properties, COMPANY_ARG);
    if (!isRecord(args) || !Object.hasOwn(args, COMPANY_ARG) || own) return { input: args };
    const { [COMPANY_ARG]: value, ...rest } = args;
    wanted = value;
    input = rest;
  }
  if (typeof wanted !== 'string' || !wanted.trim() || wanted.length > 200) return { error: `${COMPANY_ARG}: a company's name as companies.list gives it, or "this".` };
  const target = resolveCompany(services, wanted);
  if (!target) return { input };
  const refused = seatRefusal(services);
  if (refused) return { error: refused };
  return 'error' in target ? target : { input, target };
}

/**
 * Stands for a tool of another company that this one cannot describe: one it does not have, or a connected app's (`app.…`:
 * the same name here is another connector, with its own arguments). It takes any arguments – that company checks them – and
 * is never taken for harmless: it counts as an app's step that writes and sends (security/needs.ts appNeeds), so this
 * company's gate asks as strictly as for one, before that company's own gate decides. The journal shows an app's arguments as
 * it shows those of an app here; of any other tool none, because nobody here knows which of them is a secret. One per name:
 * a resend while the call runs shares its result only for the same tool (registry.ts replay).
 */
export function toolElsewhere(name: string): ToolDef {
  const tool: ToolDef = standIns.get(name) ?? {
    name, description: '', inputSchema: { type: 'object' }, category: 'write_system', needs: appNeeds(false),
    ...(appTool(name) ? {} : { hideArgs: ['*'] }),
    run: () => Promise.reject(new Error(`${name} runs only in the company that has it.`)),
  };
  standIns.set(name, tool);
  return tool;
}
const standIns = new Map<string, ToolDef>();

/**
 * The journal names the company a forwarded call runs in ("Delete secret … in Side Shop"). Its effect counts as external:
 * it happens in another runtime with that company's data, so this one cannot judge it, and a broken connection leaves it
 * unknown (never retried blindly).
 */
export function inCompany(action: ActionDescription, target: CompanyTarget): ActionDescription {
  return { ...action, summary: `${action.summary} in ${target.name}`, resource: action.resource ?? target.name, external: true };
}

/** This PC's device id, undefined while it is unknown. */
export const safeSelfId = (services: RuntimeServices): string | undefined => safe(() => services.devices.self().id);

export function safe<T>(read: () => T): T | undefined { try { return read(); } catch { return undefined; } }

export const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
