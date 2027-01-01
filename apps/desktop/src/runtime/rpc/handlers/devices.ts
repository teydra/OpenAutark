// RPC handlers: linked devices (list, rename, remove), phone/browser access (pwa.*), the live screen
// preview and the person's computer-use Stop / Resume.
// Owns: param checks and scope rules. `pwa.pushSubscribe`, `pwa.pushConfig` and `pwa.pushUnsubscribe` are open to every authenticated
// device and bound to the caller's scope; computer.activity/agentInput/stop/resume to every paired device;
// B-084 (D6): devices.list/rename/revoke/commOnly also to the owner's phone on a secure transport (as remote.*) –
// 23.12.2026: devices.list and devices.revoke to every person of the company there too, for this company's devices (devices/remove.ts);
// 24.12.2026: devices.elsewhere and the `companies` of devices.revoke only for the PC's own person (rpc/own-word.ts);
// the PC that answers has itself removed by another one (company/remove-self.ts), for a person alone, never for an agent;
// Sicher-Runde 19.11.2026 devices.wake too (Start on a PC whose app is closed, wake.ts), devices.waiting asks before it; devices.bye answers
// main's own link only (the goodbye before a deliberate stop, away.ts, and the wake helper's file for main to start it –
// pinning my own PCs and phones, wake.ts).
// devices.keep (company/held-view.ts): a person lets a device go that is on hold; no agent does, in no mode, as it lets a device in.
// devices.give/giveBack/given (18.12.2026, company/give.ts) answer the owner's own window, and a local agent in Trust AI mode; no phone of theirs (atThisDevice).
// folders.list/settle/end (19.12.2026): the synced folders as the person sees and decides them; setting one up is the AI's tool.
// Everything else (pwa.state/enable, computer.preview) is owner-only; a phone or browser is removed with devices.revoke.
// Never: implements mesh/PWA behaviour.

import { WorkforceError } from '../../../shared/errors.ts';
import type { Device } from '../../../shared/model/devices.ts';
import type { Settings } from '../../../shared/model/system.ts';
import { bad, id, input, num, onlyKeys, optBool, optId, optNum, optOneOf, optText, text } from '../params.ts';
import { computerActivityOf } from '../../computer/activity.ts';
import { wasInjected } from '../../computer/injected.ts';
import { callerDeviceName } from '../device-name.ts';
import type { Handler, HandlerContext, HandlerTable } from '../table.ts';
import { ownWord } from '../own-word.ts';
import { stillHere } from '../actor.ts';
import type { MeshApi } from '../extras.ts';
import { AWAY_REASONS } from '../../devices/away.ts';
import type { DeviceMesh } from '../../devices/mesh.ts';
import { foldersOf } from '../../devices/folders/service.ts';
import { ofCompany, removeDevice } from '../../devices/remove.ts';
import { wakeSafeCaps, writeWakeFile } from '../../devices/wake.ts';
import { currentWakeFile } from '../../devices/wake-keeper.ts';
import { startOn } from '../../devices/sync/wake-near.ts';
import { recordShutdownRuns } from '../../runs/journal.ts';
import { fromMain } from './security.ts';
import { atThisPc, isPersonScope } from '../../security/rpc-guard.ts';
import { setMemberPcSecurity } from '../../security/pc-security.ts';

const BINDS: readonly Settings['pwa']['bind'][] = ['localhost', 'lan', 'tailscale'];

/** `{endpoint?}` of pwa.pushConfig / pwa.pushUnsubscribe: a browser's https push endpoint. */
function pushEndpoint(params: unknown): string | undefined {
  const o = input(params);
  onlyKeys(o, ['endpoint']);
  const endpoint = optText(o, 'endpoint', { max: 2000 });
  if (endpoint !== undefined && !/^https:\/\//.test(endpoint)) bad('endpoint', 'an https push endpoint');
  return endpoint;
}

/**
 * Notifications on a device (point 22: one body each) – the owner's phones and browsers here, people's devices as their
 * variants (people/rpc-base.ts registers these same bodies; the people module's table has no devices.ts): a subscription is
 * bound to the caller's scope (pwa/service.ts; pwa/person-push.ts sends a person a new message of their chats).
 */
export const pushHandlers = {
  'pwa.pushSubscribe': ((params, ctx) => {
    stillHere(ctx);
    const o = input(params);
    onlyKeys(o, ['subscription']);
    const subscription = o.subscription as { endpoint?: unknown } | null | undefined;
    if (!subscription || typeof subscription !== 'object' || typeof subscription.endpoint !== 'string' || !/^https:\/\//.test(subscription.endpoint)) {
      bad('subscription', 'a PushSubscription (JSON) with an https endpoint');
    }
    if (JSON.stringify(subscription).length > 4096) bad('subscription', 'at most 4 KB');
    ctx.extras.pwa.pushSubscribe(subscription, ctx.scope);
    return { ok: true };
  }) as Handler<'pwa.pushSubscribe'>,
  'pwa.pushConfig': ((params, ctx) => { stillHere(ctx); return ctx.extras.pwa.pushConfig(ctx.scope, pushEndpoint(params)); }) as Handler<'pwa.pushConfig'>,
  'pwa.pushUnsubscribe': ((params, ctx) => { stillHere(ctx); return { ok: true, removed: ctx.extras.pwa.pushUnsubscribe(ctx.scope, pushEndpoint(params)) }; }) as Handler<'pwa.pushUnsubscribe'>,
};

/** The mesh behind extras.mesh (compose/network.ts passes core.mesh): its goodbye and wake. */
const meshOf = (ctx: HandlerContext) => ctx.extras.mesh as MeshApi & Partial<Pick<DeviceMesh, 'bye' | 'wake' | 'waiting'>>;
/** Those that are out while a person is asked about them (company/asks.ts); none where no mesh runs. */
const askedOf = (ctx: HandlerContext) => ((ctx.extras as HandlerContext['extras'] | undefined)?.mesh as MeshApi | undefined)?.asked?.() ?? [];

/**
 * devices.bye: the goodbye to every live link, then the wake helper's file (written fresh, or removed: wake-keeper.ts currentWakeFile).
 * When the system ends the session it may end this process before the runtime's own stop: the turns it cuts off are named first, so
 * the next start takes them for no crash (agents/turn-cuts.ts).
 */
async function bye(params: unknown, ctx: HandlerContext): Promise<{ ok: true; sleeper: boolean }> {
  if (!fromMain(ctx.scope)) throw new WorkforceError('forbidden', "devices.bye is the desktop app's own step right before it stops.");
  const o = input(params);
  onlyKeys(o, ['reason', 'rests']);
  const reason = optOneOf(o, 'reason', AWAY_REASONS) ?? bad('reason', 'quit, update or session-end');
  const rests = optBool(o, 'rests') === true && reason === 'quit'; // nobody quit it: this company stood still (main/company-rest.ts)
  const s = ctx.services;
  const cut = reason === 'session-end' ? s.dispatcher.activity().map((run) => run.runId) : [];
  if (cut.length) try { recordShutdownRuns(s, cut); } catch (error) { s.log.warn('cut-off runs not recorded', { runs: cut.length, error: String(error) }); }
  await meshOf(ctx).bye?.(reason, ...(rests ? [true] as const : []));
  const written = writeWakeFile(s.paths.data, currentWakeFile(s)); // W: my phones wake it too; 0.3.19: none while "Wake while closed" is off
  return { ok: true, sleeper: reason === 'quit' && written };
}

/** Whose a device is, is the app's own window's, and in Trust AI mode also whoever has this company's owner token – a local agent, a `wf --data`, the person's token over http (rpc-guard.ts atThisPc): no person of the company, no phone of the owner's, and in Secure mode none of those tokens. */
function atThisDevice(ctx: HandlerContext): void {
  if (!atThisPc(ctx)) throw new WorkforceError('forbidden', 'Only you, in the app window on this device, change whose a device is.');
}

/** A device of this company (never a PC of another one) as another person's phone sees it: without the wake key, its addresses and network cards, and the phones on its cable. */
function forPerson(device: Device): Device {
  const { macs: _macs, adbPhones: _adbPhones, ...caps } = wakeSafeCaps(device.caps);
  return { ...device, addresses: [], caps };
}

export function register(table: HandlerTable): void {
  // ---------------------------------------------------------------- linked devices
  table.add('devices.list', { agent: 'open', secure: true, person: 'member', personSecure: true, params: { type: 'object', properties: {} } }, (_params, ctx) => {
    const { scope } = ctx;
    if (scope?.kind === 'owner' && scope.agentId) {
      throw new WorkforceError('forbidden', 'Use the devices.list tool for the agent-view of linked devices.');
    }
    const devices = [...ctx.services.devices.list(), ...askedOf(ctx)]; // and one that is out, while its person is asked about it
    if (scope?.kind === 'person') return devices.filter(ofCompany).map(forPerson);
    // main 63d926cd: the person's devices need the key to wake directly; an unbound CLI/token keeps the list, not the key.
    return !scope || isPersonScope(scope) || fromMain(scope) ? devices : devices.map((device) => ({ ...device, caps: wakeSafeCaps(device.caps) }));
  });
  table.add('devices.rename', { agent: 'setup', secure: true, params: {
    type: 'object',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, name: { type: ['string', 'null'], maxLength: 60 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return ctx.extras.mesh.rename(id(o), text(o, 'name', { max: 60 }));
  });
  table.add('devices.revoke', { agent: 'setup', secure: true, person: 'member', personSecure: true, params: {
    type: 'object',
    description: 'Removes a device from the company everywhere, whoever it belongs to: signed, it reaches every linked device and the meeting server, and its links end at once. Every person of the company may. The PC that answers is removed by another PC of the company, which has to be online, and only when a person asks. A browser without a key: its token ends here. companies: the folders of the person\'s other companies on this PC it leaves too (devices.elsewhere names them), only from the device\'s own person.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, companies: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 50 } },
  } }, async (params, ctx) => {
    const o = input(params);
    const deviceId = id(o);
    const companies = Array.isArray(o.companies) ? o.companies as string[] : [];
    // a person asked about one that is out already may say that it stays out (company/asks.ts); an agent has no part in that
    const asked = !ctx.scope || isPersonScope(ctx.scope) || ctx.scope.kind === 'person' ? askedOf(ctx) : [];
    const list = () => [...ctx.services.devices.list(), ...asked];
    const device = list().find((entry) => entry.id === deviceId);
    // a person removes what devices.list shows them: a PC of another company linked here is none of theirs
    if (!device || (ctx.scope?.kind === 'person' && !ofCompany(device))) throw new WorkforceError('not_found', 'Device not found.');
    const { company, pwa, mesh } = ctx.extras;
    if (device.self) {
      if (!isPersonScope(ctx.scope) && ctx.scope?.kind !== 'person') throw new WorkforceError('forbidden', 'Only a person removes the PC that answers, in Settings › Devices.');
      if (companies.length) bad('companies', 'left out for the PC that answers');
      await company.removeSelf();
      return { ok: true };
    }
    // both asked before it goes: a phone may be removing itself, and afterwards nobody here can say whose device it was
    const own = ctx.scope !== undefined && ownWord(ctx);
    if (companies.length && !own) throw new WorkforceError('forbidden', 'Only its own person removes a device from their other companies too.');
    const others = companies.length ? ctx.extras.elsewhere.plan(deviceId, companies) : undefined;
    await removeDevice(device, { list, keyOf: (entry) => company.keyOf(entry), everywhere: (key) => company.remove(key, { own }), phone: (entry) => pwa.revoke(entry), pc: (entry) => mesh.revoke(entry) });
    const failed = await others?.();
    return { ok: true, ...(failed?.length ? { failed } : {}) };
  });
  table.add('devices.keep', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Lets a device go that is on hold here: it came into the company after another one was removed, maybe through it, and waits until a person who knows it presses Keep in Settings › Devices. Also for one that another device took out which was removed itself: Keep says that it is still the person\'s. The person\'s alone in every mode, as it lets a device in.',
    properties: { id: { type: 'string', maxLength: 128 } },
    required: ['id'],
    additionalProperties: false,
  } }, (params, ctx) => {
    if (ctx.scope !== undefined && !isPersonScope(ctx.scope)) throw new WorkforceError('forbidden', 'Only a person keeps a device that is on hold, in Settings › Devices.');
    ctx.extras.company.keep(id(input(params)));
    return { ok: true as const };
  });
  table.add('devices.elsewhere', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Asked before a person removes a device of their own: which of their other companies on this PC have it too. null for another person\'s device, or when another person asks.',
    properties: { id: { type: 'string', maxLength: 128 } },
    required: ['id'],
    additionalProperties: false,
  } }, (params, ctx) => (ownWord(ctx) ? ctx.extras.elsewhere.of(id(input(params))) : null));
  table.add('devices.commOnly', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'The device switch "Agents may work on this device", the person\'s alone in every mode: it is their way to keep agents off a device. on: true switches agents off there – no agent runs anything on it (no commands, screen, files or phone control); the person still chats and adds things.',
    properties: { id: { type: 'string', maxLength: 128 }, on: { type: 'boolean' } },
    required: ['id', 'on'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    ctx.extras.company.setCommOnly(id(o), optBool(o, 'on') ?? bad('on', 'true or false'));
    return { ok: true };
  });
  table.add('devices.setSecurity', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A CEO sets the security mode and switches of a member\'s PC (2.1.83): the whole section, without pcUse, on that PC\'s row of the devices list – the PC takes it from there and its member sees it read-only. A CEO\'s PC changes its own mode on that PC.',
    properties: { id: { type: 'string', maxLength: 128 }, security: { type: 'object' } },
    required: ['id', 'security'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    if (!isPersonScope(ctx.scope)) throw new WorkforceError('forbidden', 'A PC\'s security mode is set by the person themselves.');
    const security = setMemberPcSecurity(ctx.services, id(o), o.security);
    return { ok: true as const, security };
  });
  table.add('devices.give', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Gives devices of one person to another person of the company, at a CEO\'s device; from an agent only in Trust AI mode, when the person asked for exactly these devices and this person. ceo: true makes them a CEO in the same step; name: the name of the person who is left. All of it or nothing.',
    properties: {
      devices: { type: 'array', items: { type: 'string', maxLength: 128 }, minItems: 1, maxItems: 100 }, to: { type: 'string', maxLength: 128 },
      ceo: { type: 'boolean' }, name: { type: 'string', maxLength: 80 },
    },
    required: ['devices', 'to'],
    additionalProperties: false,
  } }, (params, ctx) => {
    atThisDevice(ctx);
    const o = input(params);
    onlyKeys(o, ['devices', 'to', 'ceo', 'name']);
    const devices = o.devices;
    if (!Array.isArray(devices) || !devices.length || devices.length > 100 || devices.some((entry) => typeof entry !== 'string' || !entry || entry.length > 128)) bad('devices', 'the ids of 1 to 100 devices');
    const ceo = optBool(o, 'ceo');
    const name = optText(o, 'name', { max: 80 });
    ctx.extras.company.give({ devices: devices as string[], to: text(o, 'to', { max: 128 }), ...(ceo !== undefined ? { ceo } : {}), ...(name !== undefined ? { name } : {}) });
    return { ok: true };
  });
  table.add('devices.giveBack', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'The reverse of the last devices.give this device was in, at a CEO\'s device, from an agent only in Trust AI mode: its devices, the name and the role it changed.',
    properties: { id: { type: 'string', maxLength: 128 } },
    required: ['id'],
    additionalProperties: false,
  } }, (params, ctx) => {
    atThisDevice(ctx);
    ctx.extras.company.giveBack(id(input(params)));
    return { ok: true };
  });
  table.add('devices.given', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'What devices.giveBack would do for this device, and the people it cannot be given to from here, with the reason; empty when there is neither.',
    properties: { id: { type: 'string', maxLength: 128 } },
    required: ['id'],
    additionalProperties: false,
  } }, (params, ctx) => {
    atThisDevice(ctx);
    return ctx.extras.company.given(id(input(params)));
  });
  table.add('devices.bye', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Sicher-Runde 19.11.2026: main\'s own link only, right before a deliberate stop – its agents move to another of my PCs that is online (not for an update), this PC tells its linked PCs why it goes (device.bye) and, on the person\'s quit, writes the wake helper\'s file; `sleeper`: main starts the helper after the sto…',
    properties: { reason: { type: ['string', 'null'] } },
  } }, (params, ctx) => bye(params, ctx));
  table.add('devices.wake', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Wakes my own linked PC: a signed wake through the meeting server to its wake helper (app closed, runtime/devices/wake.ts); when no helper answers, a Wake-on-LAN packet by its learned MACs (asleep or off) from this PC and from every other PC of mine that is on, each into its own network (runtime/devices/sync/wake-near.ts). A packet proves nothing: only that PC coming online does.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const wake = meshOf(ctx).wake;
    if (!wake) throw new WorkforceError('unavailable', 'Starting Autark on another PC is not available on this PC.');
    const device = id(o);
    return { ok: true, ...await startOn(ctx.services, device, () => wake.call(ctx.extras.mesh, device)) };
  });
  table.add('devices.waiting', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Is my own linked PC on, with only its Autark closed? True while its wake helper waits at the meeting server (runtime/devices/wake.ts); it starts nothing. An error means nobody can tell.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const waiting = meshOf(ctx).waiting;
    if (!waiting) throw new WorkforceError('unavailable', 'Starting Autark on another PC is not available on this PC.');
    return { waiting: await waiting.call(ctx.extras.mesh, id(o)) };
  });

  // ---------------------------------------------------------------- synced folders
  table.add('folders.list', { agent: 'open', secure: true, params: { type: 'object', properties: {} } }, (_params, ctx) => foldersOf(ctx.services).list());
  table.add('folders.settle', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: "Decides a synced folder's conflict as it was shown, for all its devices: keep a version's id, or 'both'. Agents use the folders.settle tool.",
    properties: { folder: { type: 'string', maxLength: 64 }, path: { type: 'string', maxLength: 4096 }, shown: { type: 'string', maxLength: 200 }, keep: { type: 'string', maxLength: 64 } },
    required: ['folder', 'path', 'shown', 'keep'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['folder', 'path', 'shown', 'keep']);
    if (typeof o.path !== 'string' || !o.path || o.path.length > 4096) bad('path', "the file's path as it was shown"); // as it is: a name may begin or end with a space
    await foldersOf(ctx.services).settle({ folder: text(o, 'folder', { max: 64 }), path: o.path as string, shown: text(o, 'shown', { max: 200 }), keep: text(o, 'keep', { max: 64 }) });
    return { ok: true };
  });
  table.add('folders.end', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: "Ends a synced folder, or with device (its id) only that device's part in it; the files stay everywhere. Agents use the folders.end tool.",
    properties: { folder: { type: 'string', maxLength: 64 }, device: { type: 'string', maxLength: 128 } },
    required: ['folder'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['folder', 'device']);
    await foldersOf(ctx.services).end(text(o, 'folder', { max: 64 }), optText(o, 'device', { max: 128 }));
    return { ok: true };
  });

  // ---------------------------------------------------------------- phone / browser access
  table.add('pwa.state', { agent: 'open', secure: true, params: { type: 'object', properties: {} } }, (_params, ctx) => ctx.extras.pwa.state());
  table.add('pwa.enable', { agent: 'setup', secure: true, params: {
    type: 'object',
    properties: { enabled: { type: ['boolean', 'null'] }, bind: { type: 'string', enum: ['localhost', 'lan', 'tailscale', null] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const enabled = optBool(o, 'enabled');
    if (enabled === undefined) bad('enabled', 'true or false');
    return ctx.extras.pwa.enable({ enabled, bind: optOneOf(o, 'bind', BINDS) });
  });
  table.add('pwa.pushSubscribe', { agent: 'setup', params: { type: 'object', properties: { subscription: {} }, additionalProperties: false } }, pushHandlers['pwa.pushSubscribe']);
  table.add('pwa.pushConfig', { agent: 'open', params: {
    type: 'object',
    description: 'Any paired device: can the PC push, its VAPID key, and is this browser\'s subscription (`endpoint`) stored?',
    properties: { endpoint: { type: ['string', 'null'] } },
  } }, pushHandlers['pwa.pushConfig']);
  table.add('pwa.pushUnsubscribe', { agent: 'setup', params: {
    type: 'object',
    description: 'Any paired device: removes only the caller\'s own subscription(s) (the owner\'s only by endpoint).',
    properties: { endpoint: { type: ['string', 'null'] } },
  } }, pushHandlers['pwa.pushUnsubscribe']);

  // ---------------------------------------------------------------- computer use
  table.add('computer.preview', { agent: 'computer', secure: true, params: {
    type: 'object',
    description: 'One current screenshot of a device\'s screen for the person\'s live view (not an agent tool).',
    properties: { deviceId: { type: ['string', 'null'], maxLength: 128 }, display: { type: ['integer', 'null'], minimum: 0, maximum: 16 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return ctx.extras.computer.preview({ deviceId: optId(o, 'deviceId'), display: optNum(o, 'display', { min: 0, max: 16 }) });
  });
  table.add('computer.activity', { agent: 'open', params: { type: 'object', description: 'What agents do on this PC right now and whether the person stopped computer use.', properties: {} } }, (_params, ctx) => computerActivityOf(ctx.services).current());
  table.add('computer.agentInput', { agent: 'open', params: {
    type: 'object', description: 'Whether the mouse or key input this PC got at a moment was an agent\'s and not the person\'s.',
    properties: { at: { type: 'integer', description: 'The moment, epoch ms.' } }, required: ['at'], additionalProperties: false,
  } }, (params, ctx) => ({ agent: wasInjected(num(input(params), 'at'), ctx.services.clock.now()) }));
  table.add('computer.stop', { agent: 'open', params: { type: 'object', description: 'The person\'s Stop: agents\' computer calls here end and new ones are refused until Resume.', properties: {} } }, (_params, ctx) => computerActivityOf(ctx.services).stop(callerDeviceName(ctx)));
  table.add('computer.resume', { agent: 'computer', params: { type: 'object', description: 'The person\'s Resume.', properties: {} } }, (_params, ctx) => computerActivityOf(ctx.services).resume());
}
