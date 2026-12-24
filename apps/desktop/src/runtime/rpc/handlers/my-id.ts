// myId.* (23.12.2026): the person's own My ID for the menu of this device (shared/model/my-id.ts has the shapes). The number and
// the list belong to whoever sits at this device: a paired phone or browser and the devices of other people have a My ID of
// their own and get none of this one, the same as while My ID is off. What the person key signs is taken from this window
// only (person/own-screen.ts); an agent of this device has its own tool for it (person/remove-tool.ts).
// connect, again, cancel, enter and decline stand here with their rules and params and answer 'unavailable' until joining fills them in.
// Owns: these registrations, their params and who may read. Never: the list, the key, the rule who may press.

import '../../../shared/model/my-id.ts';
import { codeLink } from '../../../shared/company/index.ts';
import { WorkforceError } from '../../../shared/errors.ts';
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

const notYet = (): never => { throw new WorkforceError('unavailable', 'Linking devices with My ID is not available yet.'); };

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

  table.add('myId.first', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: this is the person\'s first device, so it takes a My ID. instead: it leaves its present one with this.',
    properties: { instead: { type: 'boolean' } },
  } }, (params, ctx) => {
    const myId = service(ctx);
    const press = requireOwnScreen(ctx.scope);
    return myId.first({ instead: optBool(input(params ?? {}), 'instead') ?? false }, press);
  });

  table.add('myId.connect', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: this device asks to join the My ID typed (number) or scanned (url), one of the two. instead: it leaves its present one once the new one has proved.',
    properties: { number: { type: 'string', maxLength: 40 }, url: { type: 'string', maxLength: 2000 }, instead: { type: 'boolean' } },
  } }, (params, ctx) => {
    service(ctx);
    requireOwnScreen(ctx.scope);
    const o = input(params);
    const [number, url] = [optText(o, 'number', { max: 40 }), optText(o, 'url', { max: 2000 })];
    optBool(o, 'instead');
    if ((number === undefined) === (url === undefined)) bad('number', 'a number or a url, one of the two');
    return notYet();
  });

  table.add('myId.again', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: a new request with new digits, in the place of the last one.',
    properties: {},
  } }, (_params, ctx) => { service(ctx); requireOwnScreen(ctx.scope); return notYet(); });

  table.add('myId.cancel', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: ends this device\'s request to join.',
    properties: {},
  } }, (_params, ctx) => { service(ctx); requireOwnScreen(ctx.scope); return notYet(); });

  table.add('myId.enter', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: the two digits a new device shows, which lets it in.',
    properties: { digits: { type: 'string', maxLength: 10 } },
    required: ['digits'],
  } }, (params, ctx) => {
    service(ctx);
    requireOwnScreen(ctx.scope);
    text(input(params), 'digits', { max: 10 });
    return notYet();
  });

  table.add('myId.decline', { agent: 'person', params: {
    type: 'object',
    description: 'Own screen: "Not yours?" ends every request waiting here.',
    properties: {},
  } }, (_params, ctx) => { service(ctx); requireOwnScreen(ctx.scope); return notYet(); });

  table.add('myId.qr', { agent: 'open', params: {
    type: 'object',
    description: 'Owner: the QR code of this person\'s My ID; null until there is a number.',
    properties: { size: { type: 'string', enum: ['small', 'large'] } },
    required: ['size'],
  } }, async (params, ctx) => {
    const myId = service(ctx);
    oneOf(input(params), 'size', ['small', 'large']); // one code in two sizes
    const { number } = await myId.get();
    if (!number) return null;
    const url = codeLink(number);
    return { number, url, qrDataUrl: await ctx.extras.pwa.qr(url) };
  });

  // Until the code holds a value of its own (joining), there is nothing to run out.
  table.add('myId.qrClosed', { agent: 'open', params: {
    type: 'object',
    description: 'Owner: the menu with the QR code is closed.',
    properties: {},
  } }, (_params, ctx) => { service(ctx); return { ok: true }; });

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
