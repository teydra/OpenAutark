// RPC handlers: connecting PCs (Settings › Devices) – this PC's IDs and requests, connecting to another PC by an ID or
// address, deciding requests waiting here (a new member with a name or the person it belongs to, or – F13 – a new person;
// F17: also one waiting on another of my PCs, decided there), and the PCs on this network.
// Eine-ID 22.11.2026: remote.connect takes no role (the PC asked decides from the ID) but the name I propose as a new
// member; remote.name changes that name while my request waits. Review 22.11.2026: remote.confirm is my yes to becoming
// one of the other person's devices (the request stops at 'confirm' until then).
// The owner and – B-084 (D6) – the owner's phone on a secure transport ('settings' + secure: the app's tunnel, HTTPS or
// the tailnet; a plain LAN browser and people never), so Settings › Devices on the phone is the PC's.
// Whether other PCs may ask at all is settings.devices.findable (settings.json).
// Owns: param checks and the device tier. Never: request logic, or returning keys or session secrets.

import { WorkforceError } from '../../../shared/errors.ts';
import { readDecide } from '../../remote/mirror.ts';
import { input, onlyKeys, optBool, optText, text } from '../params.ts';
import type { RemoteApi } from '../extras.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';


function remoteOf(ctx: HandlerContext): RemoteApi {
  if (!ctx.extras.remote) throw new WorkforceError('unavailable', 'Connecting PCs is not available on this PC.');
  return ctx.extras.remote;
}

export function register(table: HandlerTable): void {
  table.add('remote.state', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: this PC (name, Remote ID, fingerprint, findable), PCs asking here, and this PC\'s own request.',
    properties: {},
  } }, (_params, ctx) => remoteOf(ctx).state());
  table.add('remote.connect', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: connect by an ID or address ("203.0.113.5", "pc.example.org:47812"). Eine-ID: the PC asked decides from the ID – its company\'s ID (or its own device ID): a new member; its person\'s ID: one of my devices. `name`: the name I propose a…',
    properties: { target: { type: ['string', 'null'], maxLength: 200 }, name: { type: ['string', 'null'], maxLength: 200 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const name = optText(o, 'name', { max: 200, allowEmpty: true })?.trim();
    return remoteOf(ctx).connect({ target: text(o, 'target', { max: 200 }), ...(name ? { name } : {}) });
  });
  table.add('remote.name', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Eine-ID: changes the name I propose while my request waits (the other side shows it at once).',
    properties: { name: { type: ['string', 'null'], maxLength: 200 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    await remoteOf(ctx).rename(text(o, 'name', { max: 200, allowEmpty: true }));
    return { ok: true as const };
  });
  table.add('remote.confirm', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Review 22.11.2026 (H1): yes to becoming one of the other person\'s devices (outgoing status \'confirm\'); the request goes on.',
    properties: {},
  } }, (_params, ctx) => remoteOf(ctx).confirm());
  table.add('remote.cancel', { agent: 'setup', secure: true, params: { type: 'object', description: 'Owner: cancels this PC\'s open request, or closes its last outcome.', properties: {} } }, (_params, ctx) => { remoteOf(ctx).cancel(); return { ok: true as const }; });
  table.add('remote.decide', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: accept or decline a request waiting on this PC or (F17) on another of my PCs (`via`); an employee\'s PC needs the person it belongs to – `personId`, or `newPerson` to make them (F13); a phone takes either too (none = mine).',
    properties: {
      id: { type: ['string', 'null'] },
      accept: { type: ['boolean', 'null'] },
      personId: { type: ['string', 'null'] },
      newPerson: { type: ['object', 'null'] },
    },
  } }, async (params, ctx) => {
    const { id, accept, personId, newPerson } = readDecide(params, (person) => Boolean(ctx.services.people?.get(person)));
    await remoteOf(ctx).decide(id, accept, personId, newPerson);
    return { ok: true as const };
  });
  table.add('remote.nearby', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: PCs on this network that accept requests (self excluded); `refresh` asks the network again.',
    properties: { refresh: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return remoteOf(ctx).nearby(optBool(o, 'refresh') ?? false);
  });
}
