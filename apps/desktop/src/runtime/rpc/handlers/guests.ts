// RPC handlers: a meeting's guest link and its door (shared/model/guest-door.ts says how a window uses them).
// Owns: the methods, their checks, that only a window or paired phone that can be in a call uses them, and only for its person's meetings.
// Never: the links (devices/guest-links.ts), the doors (devices/guest-doors.ts), who is let in (ui/meeting/guest-link.ts).

import { fromB64url, type Bytes } from '../../../shared/bytes.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { GuestAsking } from '../../../shared/model/guest-door.ts';
import { notPerson } from '../../security/rpc-guard.ts';
import { bad, id as chatId, input, optBool, optText, text, type Obj } from '../params.ts';
import { requireCallSignalKey } from '../call-signal.ts';
import { mayCall } from '../ring-device.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

/** As much as an answer may hold on the relays (shared/link/sdp-check.ts looks closer). */
const MOST_SDP = 16_000;
const name = { type: 'string', maxLength: 64 } as const;
/** As many as can knock at once (ui/meeting/guest-link.ts). */
const MOST_ASKING = 32;

function boxOf(o: Obj): string {
  const box = text(o, 'box', { max: 64 });
  let value: Bytes | undefined;
  try { value = fromB64url(box); } catch { /* not base64url */ }
  if (value?.length !== 32) bad('box', '32 bytes in base64url');
  return box;
}

function askingOf(o: Obj): GuestAsking[] {
  const list = o.asking ?? [];
  if (!Array.isArray(list) || list.length > MOST_ASKING) bad('asking', `at most ${MOST_ASKING}`);
  return list.map((one) => { const row = input(one); return { id: text(row, 'id', { max: 64 }), name: text(row, 'name', { max: 64 }) }; });
}

function may(ctx: HandlerContext, chat: string): boolean {
  try { mayCall(ctx, chat); return true; } catch { return false; }
}

async function decide(ctx: HandlerContext, id: string, accept: boolean): Promise<{ ok: true }> {
  const ask = ctx.extras.guests.asks.list().find((one) => one.id === id);
  if (ask) mayCall(ctx, ask.chat);
  await ctx.extras.guests.asks.decide(id, accept); // one that is no longer listed was answered or has ended
  return { ok: true };
}

/** The buttons of a request's notice come back as a to-do's answer, as every notice's do; undefined: a real to-do. */
export function answerGuestNotice(params: unknown, ctx: HandlerContext): Promise<never> | undefined {
  const o = input(params), id = o.id;
  if (typeof id !== 'string' || !id.startsWith('guest-')) return undefined;
  const scope = ctx.scope;
  if (scope && notPerson(scope)) throw new WorkforceError('forbidden', 'A person lets guests in.');
  if ((scope?.kind === 'device' || scope?.kind === 'person') && scope.secure !== true) throw new WorkforceError('forbidden', 'Open the HTTPS address to do this.');
  const choice = (o.answer as { choice?: unknown } | undefined)?.choice;
  return decide(ctx, id, choice === 'Let in') as Promise<never>;
}

export function register(table: HandlerTable): void {
  table.add('guests.links', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A window: the meetings (chat ids) whose guest link this PC answers.',
    properties: {},
    additionalProperties: false,
  } }, (_, ctx) => {
    requireCallSignalKey(ctx.scope);
    return { doors: ctx.extras.guests.list().filter((door) => may(ctx, door)) };
  });
  table.add('guests.waiting', { agent: 'person', person: 'member', secure: true, personSecure: true, params: {
    type: 'object',
    description: 'The guests who ask to join a meeting of this person, on this PC or a linked one.',
    properties: {},
    additionalProperties: false,
  } }, (_, ctx) => ({ asks: ctx.extras.guests.asks.list().filter((ask) => may(ctx, ask.chat)) }));
  table.add('guests.decide', { agent: 'person', person: 'member', secure: true, personSecure: true, params: {
    type: 'object',
    description: 'Lets a guest who asks to join in (accept) or not. The first answer counts.',
    properties: { id: name, accept: { type: 'boolean' } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return decide(ctx, text(o, 'id', { max: 64 }), optBool(o, 'accept') === true);
  });
  table.add('guests.listen', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A window: the guests of this meeting\'s link are heard from now on (event guests.offer). Again every 30 s, and at once when somebody asks to join or was answered. on false: this PC is not to be found now; holds false: another window or phone hears them; make: makes the link if there is none.',
    properties: { door: name, box: name, inCall: { type: 'boolean' }, asking: { type: 'array', items: { type: 'object', properties: { id: name, name }, additionalProperties: false }, maxItems: MOST_ASKING }, make: { type: 'boolean' } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params), key = requireCallSignalKey(ctx.scope), door = chatId(o, 'door');
    mayCall(ctx, door);
    return ctx.extras.guests.listen(key, { door, box: boxOf(o), inCall: optBool(o, 'inCall') ?? false, asking: askingOf(o), make: optBool(o, 'make') });
  });
  table.add('guests.answer', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A meeting window: its WebRTC answer to a guest\'s offer; without sdp the guest is refused.',
    properties: { door: name, id: name, sdp: { type: ['string', 'null'], maxLength: MOST_SDP } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    ctx.extras.guests.doors.answer(requireCallSignalKey(ctx.scope), text(o, 'door', { max: 64 }), text(o, 'id', { max: 64 }), optText(o, 'sdp', { max: MOST_SDP, multiline: true }));
    return { ok: true };
  });
  table.add('guests.met', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A meeting window: this guest proved the link.',
    properties: { door: name, id: name },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    ctx.extras.guests.doors.met(requireCallSignalKey(ctx.scope), text(o, 'door', { max: 64 }), text(o, 'id', { max: 64 }));
    return { ok: true };
  });
  table.add('guests.left', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A meeting window: the connection of this guest, who proved the link, is gone.',
    properties: { door: name, id: name },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    ctx.extras.guests.doors.left(requireCallSignalKey(ctx.scope), text(o, 'door', { max: 64 }), text(o, 'id', { max: 64 }));
    return { ok: true };
  });
  table.add('guests.close', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A window: it no longer hears this link\'s guests. end: the link is over for good, the next one is new.',
    properties: { door: name, end: { type: 'boolean' } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params), key = requireCallSignalKey(ctx.scope), door = chatId(o, 'door');
    mayCall(ctx, door);
    if (optBool(o, 'end')) ctx.extras.guests.end(door); else ctx.extras.guests.doors.close(key, door);
    return { ok: true };
  });
}
