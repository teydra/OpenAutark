// myId.* (23.12.2026): the person's own My ID for the menu of this device (shared/model/my-id.ts has the shapes). The number and
// the list belong to whoever sits at this device: a paired phone or browser and the devices of other people have a My ID of
// their own and get none of this one, the same as while My ID is off. What the person key signs is taken from this window
// only (person/own-screen.ts); an agent of this device has its own tool for it (person/remove-tool.ts).
// The digits this device shows and the value in the code go to this window alone; an error never repeats what was typed.
// Owns: these registrations, their params and who may read. Never: the list, the key, the rule who may press.

import type { MyId, MyIdEntered } from '../../../shared/model/my-id.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { readQr } from '../../../shared/link/find/links.ts';
import { isPersonNumber, readScan } from '../../../shared/person/index.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { personOf } from '../../devices/phones/whose.ts';
import { beginConnect, endConnect, newUser } from '../../person/home.ts';
import type { Entered } from '../../person/join/desk-types.ts';
import type { Target } from '../../person/join/run.ts';
import { inThisWindow, requireOwnScreen } from '../../person/own-screen.ts';
import type { MyIdService } from '../../person/service.ts';
import { bad, input, oneOf, optBool, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const MAX_KEYS = 512;

function service(ctx: HandlerContext): MyIdService {
  const { myId } = ctx.services;
  if (!myId || ctx.scope.kind !== 'owner' || ctx.scope.guest !== undefined) throw new WorkforceError('unavailable', 'My ID is not available here.');
  return myId;
}

/** The device key of the phone app that asks: this person's own phone on its own link, which proved it. */
function phoneKey(ctx: HandlerContext): string {
  const { scope, services } = ctx;
  const row = scope.kind === 'device' && scope.secure === true ? new DevicesRepo(services.db).get(scope.deviceId) : undefined;
  if (!row?.publicKey || row.revokedAt || row.kind !== 'phone' || personOf({ db: services.db, numbers: () => services.numbers }, row.id) !== '') {
    throw new WorkforceError('forbidden', 'This is not a phone of this person.');
  }
  return row.publicKey;
}

/** What was typed or scanned, one of the two. A number is typed the way it is shown, in groups. */
function target(o: Record<string, unknown>): Target {
  const [typed, url] = [optText(o, 'number', { max: 40 }), optText(o, 'url', { max: 2000 })];
  if ((typed === undefined) === (url === undefined)) bad('number', 'a number or a url, one of the two');
  if (typed !== undefined) {
    const number = typed.replace(/[\s-]/g, '');
    if (!isPersonNumber(number)) throw new WorkforceError('bad_request', 'This is no My ID. Look at the nine digits on your other device again.');
    return { number };
  }
  const qr = readQr(url);
  if (qr?.want === 'device') return { qr };
  const code = readScan(url); // an older version's code
  if (!code) throw new WorkforceError('bad_request', 'This is not the QR code of a My ID.');
  return { code };
}

const cameIn = (entered: Entered): MyIdEntered => 'no' in entered ? entered : { ok: true, device: entered.name ?? (entered.kind === 'pc' ? 'PC' : 'Phone') };

/** What this window shows after a step of this device's own request. */
async function shown(ctx: HandlerContext, step?: Promise<void> | void): Promise<MyId> {
  await step;
  return service(ctx).get({ window: inThisWindow(ctx.scope) });
}

const keyOf = (o: Record<string, unknown>): string => text(o, 'key', { max: 100 });

function keys(o: Record<string, unknown>, name: string): string[] {
  const value = o[name];
  if (!Array.isArray(value) || value.length > MAX_KEYS || value.some((key) => typeof key !== 'string' || !key || key.length > 100)) bad(name, 'a list of device keys');
  return value as string[];
}

export function register(table: HandlerTable): void {
  table.add('myId.get', { agent: 'open', params: {
    type: 'object',
    description: 'Owner: this person\'s My ID, their own devices and what changed.',
    properties: {},
  } }, (_params, ctx) => service(ctx).get({ window: inThisWindow(ctx.scope) }));

  table.add('myId.loads', { agent: 'person', params: {
    type: 'object', description: 'Own window: recent taps and unanswered questions about devices.', properties: {},
  } }, (_params, ctx) => {
    service(ctx);
    if (!inThisWindow(ctx.scope)) throw new WorkforceError('forbidden', 'Only in Autark on this PC.');
    return ctx.services.loadHolder?.view() ?? { waiting: [], loads: [] };
  });

  table.add('myId.mine', { agent: 'person', params: {
    type: 'object', description: 'Own screen: this device is mine, in answer to this question.',
    properties: { key: { type: 'string', maxLength: 100 }, by: { type: 'string', maxLength: 100 } },
    required: ['key', 'by'],
  } }, (params, ctx) => {
    service(ctx);
    const press = requireOwnScreen(ctx.scope);
    const o = input(params);
    return { ok: ctx.services.loadHolder?.mine(keyOf(o), text(o, 'by', { max: 100 }), press) ?? false };
  });

  table.add('myId.load', { agent: 'person', params: {
    type: 'object', description: 'Own screen: add a company from another of your devices.',
    properties: { key: { type: 'string', maxLength: 100 } }, required: ['key'],
  } }, (params, ctx) => {
    service(ctx);
    const press = requireOwnScreen(ctx.scope);
    if (!ctx.services.loadTap) throw new WorkforceError('unavailable', 'My ID is not available here.');
    return ctx.services.loadTap.load(keyOf(input(params)), press);
  });

  table.add('myId.companies', { agent: 'person', params: {
    type: 'object',
    description: 'Own window: companies on your other devices, not on this one.',
    properties: {},
  } }, (_params, ctx) => {
    service(ctx);
    if (!inThisWindow(ctx.scope)) throw new WorkforceError('forbidden', 'Only in Autark on this PC.');
    return ctx.services.personCompanies?.menu() ?? [];
  });

  table.add('myId.first', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: this is the person\'s first device, so it takes a My ID. instead: it leaves its present one with this. apart: the profiles in others that are somebody else\'s.',
    properties: { instead: { type: 'boolean' }, apart: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: MAX_KEYS } },
  } }, (params, ctx) => {
    const myId = service(ctx);
    const press = requireOwnScreen(ctx.scope);
    const o = input(params ?? {});
    return myId.first({ instead: optBool(o, 'instead') ?? false, apart: o.apart === undefined ? [] : keys(o, 'apart') }, press);
  });

  table.add('myId.newUser', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen, only while this device has no company: saves its user with this name and picture, keeping My ID if already linked.',
    properties: { name: { type: 'string', maxLength: 80 }, picture: { type: 'string', maxLength: 48000 } },
    required: ['name'],
  } }, async (params, ctx) => {
    const myId = service(ctx);
    const press = requireOwnScreen(ctx.scope);
    const o = input(params);
    const picture = optText(o, 'picture', { max: 48_000 });
    await newUser(ctx.services, myId, { name: text(o, 'name', { max: 80 }), ...(picture ? { picture } : {}) }, press);
    return shown(ctx);
  });

  table.add('myId.connect', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: this device asks to join the My ID typed (number) or scanned (url), one of the two. instead: it leaves its present one once the new one has proved.',
    properties: { number: { type: 'string', maxLength: 40 }, url: { type: 'string', maxLength: 2000 }, instead: { type: 'boolean' } },
  } }, (params, ctx) => {
    const myId = service(ctx);
    const press = requireOwnScreen(ctx.scope);
    const o = input(params);
    const to = target(o);
    beginConnect(ctx.services.host.app);
    return shown(ctx, myId.join(to, { instead: optBool(o, 'instead') ?? false }, press));
  });

  table.add('myId.again', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: a new request with new digits, in the place of the last one.',
    properties: {},
  } }, (_params, ctx) => shown(ctx, service(ctx).joinAgain(requireOwnScreen(ctx.scope))));

  table.add('myId.cancel', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: ends this device\'s request to join. With waiting, only cancel that pending entry.',
    properties: { waiting: { type: 'string', maxLength: 64 } },
  } }, (params, ctx) => {
    const myId = service(ctx);
    const press = requireOwnScreen(ctx.scope);
    const o = input(params);
    const waiting = 'waiting' in o ? text(o, 'waiting', { max: 64 }) : undefined;
    if (myId.joinCancel(press, waiting) && waiting === undefined) endConnect(ctx.services.host.app);
    return shown(ctx);
  });

  table.add('myId.enter', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: the digits a new device shows (four, or two of an older version), which let it in.',
    properties: { digits: { type: 'string', maxLength: 10 }, group: { type: 'string', maxLength: 64 } },
    required: ['digits'],
  } }, async (params, ctx) => {
    const myId = service(ctx);
    const press = requireOwnScreen(ctx.scope);
    const o = input(params);
    return cameIn(await myId.enter(text(o, 'digits', { max: 10 }).trim(), press, 'group' in o ? text(o, 'group', { max: 64 }) : undefined));
  });

  table.add('myId.own', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: whether the device that came with the link copied here is the person\'s own (yes), which lets it in.',
    properties: { id: { type: 'string', maxLength: 64 }, yes: { type: 'boolean' } },
    required: ['id', 'yes'],
  } }, async (params, ctx) => {
    const myId = service(ctx);
    const press = requireOwnScreen(ctx.scope);
    const o = input(params);
    return cameIn(await myId.answer(text(o, 'id', { max: 64 }), optBool(o, 'yes') ?? false, press));
  });

  table.add('myId.decline', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: "Not yours?" ends every request waiting here.',
    properties: {},
  } }, async (_params, ctx) => { await service(ctx).decline(requireOwnScreen(ctx.scope)); return { ok: true }; });

  table.add('myId.clipboard', { agent: 'person', params: {
    type: 'object',
    description: 'This PC\'s shared clipboard: a copied text or picture reaches this person\'s other connected devices. With on it is switched.',
    properties: { on: { type: 'boolean' } },
  } }, (params, ctx) => {
    service(ctx);
    const { clipboard } = ctx.services;
    if (!clipboard) throw new WorkforceError('unavailable', 'The shared clipboard is not available here.');
    const on = optBool(input(params), 'on');
    if (on !== undefined) clipboard.turn(on);
    return { on: clipboard.on() };
  });

  table.add('myId.linked', { agent: 'phone', params: {
    type: 'object',
    description: 'The Android app on its own link: how this PC stands with My ID (what: look), or this phone\'s word to come in (what: join).',
    properties: {
      what: { type: 'string', enum: ['look', 'join'] }, is: { type: 'string', maxLength: 10 }, name: { type: 'string', maxLength: 200 },
      root: { type: 'string', maxLength: 100 }, key: { type: 'string', maxLength: 100 }, join: { type: 'string', maxLength: 64 }, sig: { type: 'string', maxLength: 200 },
      card: { type: 'object' },
    },
    required: ['what'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const key = phoneKey(ctx);
    if (!ctx.services.myIdLinked) throw new WorkforceError('unavailable', 'My ID is not ready here.');
    return ctx.services.myIdLinked.hear(key, params);
  });

  table.add('myId.qr', { agent: 'open', params: {
    type: 'object',
    description: 'Owner: the QR code of this person\'s My ID, the same until a device came in with it; null until there is a number, and outside the window that speaks for My ID.',
    properties: { size: { type: 'string', enum: ['small', 'large'] } },
    required: ['size'],
  } }, async (params, ctx) => {
    const myId = service(ctx);
    oneOf(input(params), 'size', ['small', 'large']); // one code in two sizes
    const { number } = myId.codes;
    const url = number && inThisWindow(ctx.scope) ? await myId.codes.code() : undefined;
    return number && url ? { number, url, qrDataUrl: await ctx.extras.pwa.qr(url) } : null;
  });

  table.add('myId.link', { agent: 'open', params: {
    type: 'object',
    description: 'Owner: a link of its own to copy as text for a new device; who comes with it needs a yes here. null like myId.qr.',
    properties: {},
  } }, async (_params, ctx) => {
    const myId = service(ctx);
    const url = inThisWindow(ctx.scope) ? await myId.codes.link() : undefined;
    return url ? { url } : null;
  });

  table.add('myId.qrClosed', { agent: 'open', params: {
    type: 'object',
    description: 'Owner: the menu with the QR code is closed.',
    properties: {},
  } }, (_params, ctx) => { const myId = service(ctx); if (inThisWindow(ctx.scope)) myId.codes.codeClosed(); return { ok: true }; });

  table.add('myId.falls', { agent: 'open', params: {
    type: 'object',
    description: 'Owner: the devices that go as well when this one is removed.',
    properties: { key: { type: 'string', maxLength: 100 } },
    required: ['key'],
  } }, (params, ctx) => ({ falls: service(ctx).falls(keyOf(input(params))) }));

  table.add('myId.remove', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: removes one of the person\'s devices. asked: the keys myId.falls showed; mine: those of them that stay.',
    properties: {
      key: { type: 'string', maxLength: 100 },
      asked: { type: 'array', items: { type: 'string' } },
      mine: { type: 'array', items: { type: 'string' } },
    },
    required: ['key', 'asked', 'mine'],
  } }, (params, ctx) => {
    const myId = service(ctx);
    const press = requireOwnScreen(ctx.scope);
    const o = input(params);
    return myId.remove({ key: keyOf(o), asked: keys(o, 'asked'), mine: keys(o, 'mine') }, press);
  });
}
