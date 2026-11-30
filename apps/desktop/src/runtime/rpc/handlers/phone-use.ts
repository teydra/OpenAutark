// RPC handlers (B-078, D5/D6): the owner's Android phone. phoneUse.attach – the app's own use socket makes phone use
// reachable while it is open (phone/app-driver.ts hears it on the bus) and gets my PCs back (this PC and my other PCs,
// never an employer's or an employee's), so the phone tunnels to one that is online; phoneUse.reply answers one
// phoneUse.request. Both only for the paired phone app itself (secure transport, a phone row with its key); so is
// phone.pcs – the same list for the iPhone web app, which claims no phone use; phone.forget – the phone app removes its
// own row (its Forget). phone.pairLink (the owner and – B-084 (D6) – my phone on a secure transport, 'settings' + secure,
// so another phone scans it off this one): this PC's Remote ID and the QR of its pair link, shown beside My ID in
// Settings › Devices › Add a device (shared/api/methods-phone.ts PHONE_PAIR_LINK). F17 (16.11.2026): this PC's own ID,
// from its key – not my person code, which the meeting server answers with one of my PCs that is online (no PC is first) – so the request lands on the PC
// whose screen shows the QR. Two IDs 24.11.2026 (owner: "nicht drei IDs … ein QR-Code einfach neben My ID"): that ID is
// only inside the QR, never shown as digits; a phone that types My ID instead asks one of my PCs that is online and is accepted on any of
// my PCs (remote/mirror.ts) – test/unit/rendezvous/phone-pair.test.ts holds both ways.
// F29 stage 1: each PC comes with its peer listener addresses, so the Android app reaches it directly when one answers.
// Owns: param checks. Never: drives the phone or decides what it does.

import '../../../shared/api/methods-phone.ts';
import { phonePairLink, type PhonePc } from '../../../shared/api/methods-phone.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { validAddress } from '../../devices/pair-proof.ts';
import { MAX_ADDRESSES } from '../../devices/reach.ts';
import { DevicesRepo, type DeviceRecord } from '../../devices/repo.ts';
import { qrDataUrl } from '../../pwa/qr.ts';
import { remoteIdOf } from '../../remote/id.ts';
import { bad, capJson, input, onlyKeys, optBool, optObj, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import type { RuntimeServices } from '../../contracts.ts';

/** A screenshot answer stays below this (JPEG of a phone screen: a few hundred KB). */
const REPLY_MAX = 6_000_000;

/**
 * The phone app itself: a device scope on a secure transport (the app's loopback tunnel through the meeting server)
 * whose row is a paired phone with its own key (rendezvous pairing). A QR-paired browser, or anything on plain LAN
 * http, never becomes a phone here – phone.type sends resolved secrets to the attached phone.
 */
function deviceOf(ctx: HandlerContext): string {
  const refuse = () => { throw new WorkforceError('forbidden', 'Only the phone app itself attaches for phone use.'); };
  if (ctx.scope.kind !== 'device' || ctx.scope.secure !== true) return refuse();
  const record = new DevicesRepo(ctx.services.db).get(ctx.scope.deviceId);
  if (!record || record.revokedAt || record.kind !== 'phone' || !record.publicKey) return refuse();
  return ctx.scope.deviceId;
}

/** This PC and my other PCs (no employer's or employee's PC) with the key the phone pins and – F29 – their peer addresses. */
export function myPcs(s: Pick<RuntimeServices, 'db'>): PhonePc[] {
  const own = (record: DeviceRecord) => record.kind === 'pc' && !record.revokedAt && record.status !== 'revoked' && !record.personId && record.joinedAs !== 'employee' && Boolean(record.publicKey);
  return new DevicesRepo(s.db).list({ kinds: ['pc'] }).filter(own)
    .sort((a, b) => Number(b.self) - Number(a.self))
    .slice(0, 16)
    .map((record) => {
      const addresses = [...new Set(record.addresses.filter(validAddress))].slice(0, MAX_ADDRESSES);
      return { deviceId: record.id, name: record.name, fingerprint: record.fingerprint, publicKey: record.publicKey!, ...(addresses.length ? { addresses } : {}) };
    });
}

export function register(table: HandlerTable): void {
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

  table.add('phoneUse.reply', { agent: 'phone', params: {
    type: 'object',
    description: 'The answer to one phoneUse.request.',
    properties: { id: { type: ['string', 'null'], maxLength: 40 }, result: {}, error: { type: ['object', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const deviceId = deviceOf(ctx);
    const o = input(params);
    const id = text(o, 'id', { max: 40 });
    const error = optObj(o, 'error');
    capJson('result', o.result, REPLY_MAX);
    ctx.services.bus.emit('phoneUse.reply', {
      deviceId, id,
      ...(error ? { error: { code: text(error, 'code', { max: 40 }), message: optText(error, 'message', { max: 300 }) ?? '' } } : { result: o.result }),
    });
    return { ok: true as const };
  });

  table.add('phone.pcs', { agent: 'open', params: {
    type: 'object',
    description: 'The paired phone itself (the iPhone web app, which has no phone use): my PCs it pins and tunnels to.',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    deviceOf(ctx);
    return { pcs: myPcs(ctx.services) };
  });

  // "Forget this phone" in the phone app: its own row ends like Remove on the PC (token, push subscriptions, the pin;
  // the roster carries the revoked row to my other PCs). The answer still reaches the phone: the pin drains for a moment.
  table.add('phone.forget', { agent: 'setup', params: {
    type: 'object',
    description: 'The paired phone itself ("Forget this phone"): its own row, token and push subscriptions end, on every PC of the roster.',
    properties: {},
    additionalProperties: false,
  } }, async (params, ctx) => {
    const deviceId = deviceOf(ctx);
    await ctx.extras.pwa.revoke(deviceId);
    return { ok: true as const };
  });

  table.add('phone.pairLink', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Owner: the phone QR beside My ID (Settings › Devices) – this PC\'s Remote ID and the QR of its pair link.',
    properties: {},
  } }, async (_params, ctx) => {
    const fingerprint = ctx.extras.remote?.state().self.fingerprint;
    if (!fingerprint) throw new WorkforceError('unavailable', 'Connecting devices is not available on this PC.');
    const remoteId = remoteIdOf(fingerprint);
    const url = phonePairLink(remoteId);
    return { remoteId, url, qrDataUrl: await qrDataUrl(url) };
  });
}
