// RPC handlers: the door of a meeting's guest link (shared/model/guest-door.ts says how a window uses it).
// Owns: the methods, their checks, that only a window or paired phone that can be in a call opens a door, and only its own.
// Never: the doors (devices/guest-doors.ts), who is let in (ui/meeting/guest-link.ts).

import { fromB64url, type Bytes } from '../../../shared/bytes.ts';
import { bad, input, optText, text, type Obj } from '../params.ts';
import { requireCallSignalKey } from '../call-signal.ts';
import type { HandlerTable } from '../table.ts';

/** As much as an answer may hold on the relays (shared/link/sdp-check.ts looks closer). */
const MOST_SDP = 16_000;
const name = { type: 'string', maxLength: 64 } as const;

function bytes(o: Obj, key: string, length: number): Bytes {
  let value: Bytes | undefined;
  try { value = fromB64url(text(o, key, { max: 64 })); } catch { /* not base64url */ }
  if (value?.length !== length) bad(key, `${length} bytes in base64url`);
  return value;
}

export function register(table: HandlerTable): void {
  table.add('guests.listen', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A meeting window: guests of this link are heard from now on (event guests.offer). Again every 30 s while the link is valid. on false: this PC is not to be found now.',
    properties: { door: name, root: name, place: name },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return { on: ctx.extras.guests.listen(requireCallSignalKey(ctx.scope), { door: text(o, 'door', { max: 64 }), root: bytes(o, 'root', 32), place: bytes(o, 'place', 8) }) };
  });
  table.add('guests.answer', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A meeting window: its WebRTC answer to a guest\'s offer; without sdp the guest is refused.',
    properties: { door: name, id: name, sdp: { type: ['string', 'null'], maxLength: MOST_SDP } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    ctx.extras.guests.answer(requireCallSignalKey(ctx.scope), text(o, 'door', { max: 64 }), text(o, 'id', { max: 64 }), optText(o, 'sdp', { max: MOST_SDP, multiline: true }));
    return { ok: true };
  });
  table.add('guests.met', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A meeting window: this guest proved the link.',
    properties: { door: name, id: name },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    ctx.extras.guests.met(requireCallSignalKey(ctx.scope), text(o, 'door', { max: 64 }), text(o, 'id', { max: 64 }));
    return { ok: true };
  });
  table.add('guests.left', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A meeting window: the connection of this guest, who proved the link, is gone.',
    properties: { door: name, id: name },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    ctx.extras.guests.left(requireCallSignalKey(ctx.scope), text(o, 'door', { max: 64 }), text(o, 'id', { max: 64 }));
    return { ok: true };
  });
  table.add('guests.close', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A meeting window: the guest link ended, nobody new finds it.',
    properties: { door: name },
    additionalProperties: false,
  } }, (params, ctx) => {
    ctx.extras.guests.close(requireCallSignalKey(ctx.scope), text(input(params), 'door', { max: 64 }));
    return { ok: true };
  });
}
