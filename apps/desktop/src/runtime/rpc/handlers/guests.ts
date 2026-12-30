// RPC handlers: a meeting's guest link and its door (shared/model/guest-door.ts says how a window uses them).
// Owns: the methods, their checks, that only a window or paired phone that can be in a call uses them, and only for its person's meetings.
// Never: the links (devices/guest-links.ts), the doors (devices/guest-doors.ts), who is let in (ui/meeting/guest-link.ts).

import { fromB64url, type Bytes } from '../../../shared/bytes.ts';
import { bad, id as chatId, input, optBool, optStrings, optText, text, type Obj } from '../params.ts';
import { requireCallSignalKey } from '../call-signal.ts';
import { mayCall } from '../ring-device.ts';
import type { HandlerTable } from '../table.ts';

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

export function register(table: HandlerTable): void {
  table.add('guests.links', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A window: the meetings (chat ids) whose guest link this PC answers.',
    properties: {},
    additionalProperties: false,
  } }, (_, ctx) => {
    requireCallSignalKey(ctx.scope);
    return { doors: ctx.extras.guests.list().filter((door) => { try { mayCall(ctx, door); return true; } catch { return false; } }) };
  });
  table.add('guests.listen', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A window: the guests of this meeting\'s link are heard from now on (event guests.offer). Again every 30 s, and at once when somebody asks to join or was answered. on false: this PC is not to be found now; holds false: another window or phone hears them; make: makes the link if there is none.',
    properties: { door: name, box: name, inCall: { type: 'boolean' }, asking: { type: 'array', items: name, maxItems: MOST_ASKING }, make: { type: 'boolean' } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params), key = requireCallSignalKey(ctx.scope), door = chatId(o, 'door');
    mayCall(ctx, door);
    return ctx.extras.guests.listen(key, { door, box: boxOf(o), inCall: optBool(o, 'inCall') ?? false, asking: optStrings(o, 'asking', { maxItems: MOST_ASKING, max: 64 }) ?? [], make: optBool(o, 'make') });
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
