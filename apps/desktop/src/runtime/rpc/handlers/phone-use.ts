// RPC handlers (B-078, D5/D6): the owner's Android phone. phoneUse.attach – the app on its link makes phone use reachable
// while that link stands (phone/app-driver.ts hears it on the bus) and gets my PCs back (this PC and my other PCs, never an
// employer's, an employee's or another CEO's), so the phone tunnels to one that is online. identity-sync P8: the steps are calls to the
// phone on that same link (devices/phones), its answers their replies – no phoneUse.reply method. Only for the paired
// phone app itself (secure transport, a phone row with its key); so are phoneUse.agents – the phone's own switch
// "Agents may work on this phone", which the phone holds by itself (Android AgentsHere) and the devices list shows –,
// phone.forget – the phone app removes its own row (its Forget) – and phone.leave (its person leaves the company everywhere).
// phone.pass – a room at a company PC for its link to another phone it can't reach directly.
// These three also serve another user's phone (a member's, or another CEO's, on a CEO's PC): it ends itself there as well.
// (the QR of a pairing code is remote.qr: shared/company/codes.ts codeLink, the PHONE_PAIR_LINK of shared/api/methods-phone.ts.)
// F29 stage 1: each PC comes with its peer listener addresses, so the Android app reaches it directly when one answers.
// Owns: param checks. Never: drives the phone or decides what it does.

import '../../../shared/api/methods-phone.ts';
import { type PhonePc } from '../../../shared/api/methods-phone.ts';
import { LINE_TEXT_MAX } from '../../../shared/model/task-center.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { passForPhone } from '../../calls/relay/relay-wiring.ts';
import { heldDevice } from '../../company/rules.ts';
import { validAddress } from '../../devices/pair-proof.ts';
import { MAX_ADDRESSES } from '../../devices/reach.ts';
import { DevicesRepo, type DeviceRecord } from '../../devices/repo.ts';
import type { DeviceMesh } from '../../devices/mesh.ts';
import { ownRow } from '../../devices/sync/home.ts';
import { ringToken, setRingToken } from '../../pwa/ring-tokens.ts';
import { bad, input, num, obj, onlyKeys, optBool, optObj, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import type { RuntimeServices } from '../../contracts.ts';

/**
 * The phone app itself: a device scope on a secure transport (its own link: identity-sync P8, devices/phones)
 * whose row is a paired phone with its own key (rendezvous pairing). A QR-paired browser, or anything on plain LAN
 * http, never becomes a phone here – phone.act sends resolved secrets to the attached phone.
 */
function deviceOf(ctx: HandlerContext): string {
  return appOf(ctx, false).id;
}

/** The phone app itself, whoever of the company it belongs to: what it does here ends its own row or its own person's stay, nothing else. */
function ownPhoneOf(ctx: HandlerContext): DeviceRecord & { publicKey: string } {
  return appOf(ctx, true);
}

/** `others`: another user's phone counts too. */
function appOf(ctx: HandlerContext, others: boolean): DeviceRecord & { publicKey: string } {
  const { scope } = ctx;
  const phone = scope.kind === 'device' || (others && scope.kind === 'person') ? scope : undefined;
  const record = phone?.secure === true ? new DevicesRepo(ctx.services.db).get(phone.deviceId) : undefined;
  if (!record?.publicKey || record.revokedAt || record.kind !== 'phone') throw new WorkforceError('forbidden', 'Only the phone app itself attaches for phone use.');
  return { ...record, publicKey: record.publicKey };
}

/**
 * This PC and my other PCs (no employer's, employee's or other CEO's PC) with the key the phone pins and – F29 – their peer
 * addresses. The phone that asks is this PC's user's (devices/phones/whose.ts); a PC the lists name no user of stays in,
 * unless the company has several CEOs (devices/sync/home.ts ownRow).
 */
export function myPcs(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'numbers'>>): PhonePc[] {
  const me = s.numbers?.self()?.user;
  const another = (record: DeviceRecord) => { const user = s.numbers?.deviceByRef(record.id)?.user; return me !== undefined && user !== undefined && user !== me; };
  const own = (record: DeviceRecord) => !another(record) && ownRow(s.db, record.id) && record.kind === 'pc' && !record.revokedAt && record.status !== 'revoked' && !record.personId && record.joinedAs !== 'employee' && Boolean(record.publicKey) && !(s.numbers?.held && heldDevice(s.numbers, record.publicKey));
  return new DevicesRepo(s.db).list({ kinds: ['pc'] }).filter(own)
    .sort((a, b) => Number(b.self) - Number(a.self))
    .slice(0, 16)
    .map((record) => {
      const addresses = [...new Set(record.addresses.filter(validAddress))].slice(0, MAX_ADDRESSES);
      return { deviceId: record.id, name: record.name, fingerprint: record.fingerprint, publicKey: record.publicKey!, ...(addresses.length ? { addresses } : {}) };
    });
}

/** This PC's caps say which phones have their own switch, so every PC shows it as the phone's (DeviceCaps.switchPhones); phones gone from the list go. */
function ownsSwitch(ctx: HandlerContext, deviceId: string): void {
  const repo = new DevicesRepo(ctx.services.db);
  const held = repo.self()?.caps.switchPhones ?? [];
  if (held.includes(deviceId)) return;
  const phones = new Set(repo.list({ kinds: ['phone'] }).map((phone) => phone.id));
  const mesh = ctx.extras.mesh as typeof ctx.extras.mesh & Partial<Pick<DeviceMesh, 'updateSelf'>>; // compose/network.ts passes core.mesh
  mesh.updateSelf?.({ caps: { switchPhones: [...held.filter((id) => phones.has(id)), deviceId] } });
}

export function register(table: HandlerTable): void {
  table.add('phone.log', { agent: 'open', secure: true, params: {
    type: 'object', description: 'A diagnostic event from the paired phone.', properties: {
      id: { type: 'string', maxLength: 128 }, at: { type: 'string', maxLength: 64 },
      event: { type: 'string', maxLength: 128 }, fields: { type: 'object', maxProperties: 32, additionalProperties: { type: ['string', 'number', 'boolean'] } },
    }, required: ['id', 'at', 'event', 'fields'], additionalProperties: false,
  } }, (params, ctx) => {
    const device = deviceOf(ctx);
    const o = input(params);
    onlyKeys(o, ['id', 'at', 'event', 'fields']);
    const id = text(o, 'id', { max: 128 });
    const at = text(o, 'at', { max: 64 });
    const event = text(o, 'event', { max: 128 });
    const fields = obj(o, 'fields');
    if (Object.getPrototypeOf(fields) !== Object.prototype && Object.getPrototypeOf(fields) !== null) bad('fields', 'a plain object');
    const entries = Object.entries(fields);
    if (entries.length > 32) bad('fields', 'at most 32 entries');
    for (const [key, value] of entries) {
      if (!key.trim() || key.length > 128 || /[\r\n]/.test(key)) bad('fields', 'keys of at most 128 characters on one line');
      if (typeof value === 'string') text(fields, key, { max: 4096, allowEmpty: true, multiline: true });
      else if (typeof value === 'number') num(fields, key, { integer: false });
      else if (typeof value !== 'boolean') bad(`fields.${key}`, 'a string, number or boolean');
    }
    ctx.services.log.warn('phone log', { device, id, at, event, fields });
    return { ok: true as const };
  });

  table.add('phoneUse.attach', { agent: 'phone', params: {
    type: 'object',
    description: 'The Android app\'s own socket: phone use is reachable on this connection until it closes; the answer lists my PCs.',
    properties: { model: { type: ['string', 'null'], maxLength: 60 }, screen: { type: ['object', 'null'] }, ready: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const deviceId = deviceOf(ctx);
    const o = input(params);
    const screen = optObj(o, 'screen');
    const size = (key: string) => {
      const value = screen?.[key];
      return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 20_000 ? value : bad(`screen.${key}`, 'pixels');
    };
    const model = optText(o, 'model', { max: 60 });
    const ready = optBool(o, 'ready');
    const bus = ctx.services.bus;
    bus.emit('phoneUse.attached', { deviceId, on: true, ...(model ? { model } : {}), ...(screen ? { screen: { width: size('width'), height: size('height') } } : {}), ...(ready === undefined ? {} : { ready }) });
    ctx.signal.addEventListener('abort', () => bus.emit('phoneUse.attached', { deviceId, on: false }), { once: true });
    return { pcs: myPcs(ctx.services) };
  });

  table.add('phoneUse.agents', { agent: 'phone', params: {
    type: 'object',
    description: 'The paired phone itself: whether its person lets agents work on it (its own switch). news: they changed it there since this PC last heard.',
    properties: { on: { type: 'boolean' }, news: { type: 'boolean' } },
    required: ['on', 'news'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const deviceId = deviceOf(ctx);
    const o = input(params);
    const on = optBool(o, 'on') ?? bad('on', 'true or false');
    const news = optBool(o, 'news') ?? bad('news', 'true or false');
    const off = new DevicesRepo(ctx.services.db).get(deviceId)?.commOnly === true;
    const next = news ? !on : off || !on; // without news an off stands, whoever said it: nothing goes on by itself
    if (next !== off) ctx.extras.company.setCommOnly(deviceId, next);
    ownsSwitch(ctx, deviceId);
    return { on: !next };
  });

  // 3.4.13: the person's line from the bubble, for the ONE run that holds this phone (phone/bubble-input.ts): it goes to that run at
  // once (dispatcher.tell), never a chat. The phone is the paired phone itself (deviceOf), the run must have used exactly this phone.
  table.add('phoneUse.line', { agent: 'phone', params: {
    type: 'object',
    description: 'The paired phone itself: what the person typed into the bubble, for the run that holds this phone (job) – once per client id.',
    properties: { job: { type: 'string', minLength: 1, maxLength: 128 }, id: { type: 'string', minLength: 1, maxLength: 128 }, text: { type: 'string', minLength: 1, maxLength: LINE_TEXT_MAX } },
    required: ['job', 'id', 'text'], additionalProperties: false,
  } }, async (params, ctx) => {
    const deviceId = deviceOf(ctx);
    const o = input(params);
    onlyKeys(o, ['job', 'id', 'text']);
    const inputs = ctx.services.phones?.inputs;
    if (!inputs) throw new WorkforceError('not_found', 'Phone use is not available on this PC.');
    await inputs.accept(deviceId, { job: text(o, 'job', { max: 128 }), id: text(o, 'id', { max: 128 }), text: text(o, 'text', { max: LINE_TEXT_MAX, multiline: true }) });
    return { ok: true as const };
  });

  // "Delete from this phone" in the phone app: its own row ends like Remove on a device of the company (push subscriptions, the pin; the devices
  // list carries the removed row to my other devices). The answer goes out before the removal closes the phone's connection
  // (main e9807285, replyNow: rpc/server.ts sends it at once, the link's frames carry it before the channel ends).
  // The device is the caller's own, never a parameter (pwa/ring-tokens.ts).
  table.add('phone.ringToken', { agent: 'setup', person: 'member', personSecure: true, params: {
    type: 'object', description: "This iPhone's push token from Apple and its environment; token null: it takes no rings any more.",
    properties: { token: { type: ['string', 'null'] }, env: { type: 'string' } }, additionalProperties: false,
  } }, (params, ctx) => {
    const key = ownPhoneOf(ctx).publicKey;
    const p = input(params);
    onlyKeys(p, ['token', 'env']);
    const entry = p.token === null ? undefined : ringToken(p.token, p.env);
    if (p.token !== null && !entry) bad('token', 'lowercase hex from Apple with env "sandbox" or "production", or null');
    setRingToken(ctx.services, key, entry);
    return { ok: true as const };
  });
  table.add('phone.forget', { agent: 'setup', person: 'member', personSecure: true, params: {
    type: 'object',
    description: 'The paired phone itself ("Delete from this phone"): its own row and push subscriptions end, on every device of the company. gone: its signed goodbye.',
    properties: { gone: { type: 'object' } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const phone = ownPhoneOf(ctx);
    const result = { ok: true as const };
    const { replyNow } = ctx;
    // 23.12.2026: its goodbye goes on to my other PCs, and says later that the phone went by itself (company/gone.ts)
    if (params?.gone !== undefined && await ctx.extras.company.phoneGone(phone.publicKey, params.gone)) { replyNow?.(result); return result; }
    await ctx.extras.pwa.revoke(phone.id, replyNow && (() => replyNow(result)));
    return result;
  });

  // 29.12.2026: the phone and another phone found no direct way to each other: they meet at a company PC (devices/pass.ts)
  table.add('phone.pass', { agent: 'setup', person: 'member', personSecure: true, params: {
    type: 'object',
    description: 'The paired phone itself: two logins at a company PC that passes on its link to another phone, the first for itself; {} when there is none now. id: the passage it has goes on, said every few minutes; with end it is over.',
    properties: { id: { type: 'string' }, end: { type: 'boolean' } },
    additionalProperties: false,
  } }, (params, ctx) => passForPhone(ctx.services, ownPhoneOf(ctx).publicKey, params ?? {}));

  // 21.12.2026: "Remove <person> from <company>" in the phone app's company menu – the answer goes out once this PC keeps the leave, before
  // it acts on it and the phone's channel ends (as phone.forget; runtime/company/leaving.ts forPhone). A phone that was given to
  // another person is refused without `at`, or with one from before that: the wish may be of whoever had it before.
  table.add('phone.leave', { agent: 'setup', person: 'member', personSecure: true, params: {
    type: 'object',
    description: 'The paired phone itself: its person leaves this company on every device of theirs. at: when they asked (epoch ms), for a wish the phone kept while no PC answered.',
    properties: { at: { type: 'integer', minimum: 0 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const key = ownPhoneOf(ctx).publicKey;
    const result = { ok: true as const };
    const { replyNow } = ctx;
    await ctx.extras.company.leaveForPhone(key, () => replyNow?.(result), params?.at);
    return result;
  });
}
