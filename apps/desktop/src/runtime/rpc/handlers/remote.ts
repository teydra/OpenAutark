// RPC handlers: pairing devices to the company (Settings › Devices; identity-sync §3.4, P5 30.11.2026) – this device's
// codes and requests, "Enter a code" (a Company ID or My ID), deciding requests waiting here or on another device (Accept
// names the device and, for a Company ID join, the person), the codes' QR, and a new Company ID (a CEO's device).
// The owner and the owner's phone on a secure transport, so Settings › Devices on the phone is the device's.
// Whether other devices may ask at all is settings.devices.findable (settings.json).
// Owns: param checks. Never: request logic, or returning keys or session secrets.

import { WorkforceError } from '../../../shared/errors.ts';
import { codeLink } from '../../../shared/company/index.ts';
import { readDecide } from '../../remote/shown.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { input, optText, text } from '../params.ts';
import type { RemoteApi } from '../extras.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const NAME = { type: ['string', 'null'], maxLength: 200 };

function remoteOf(ctx: HandlerContext): RemoteApi {
  if (!ctx.extras.remote) throw new WorkforceError('unavailable', 'Pairing devices is not available on this device.');
  return ctx.extras.remote;
}

export function register(table: HandlerTable): void {
  table.add('remote.state', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: this device (name, codes, numbers, findable), the devices asking here, and this device\'s own request.',
    properties: {},
  } }, (_params, ctx) => { const remote = remoteOf(ctx); remote.codesShown?.(); return remote.state(); }); // 11.12.2026: the codes are on screen – the linking window
  table.add('remote.connect', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: "Enter a code" – a Company ID or My ID (or the QR\'s link); `name`: the name I propose for my person (Company ID).',
    properties: { code: { type: 'string', maxLength: 200 }, name: NAME },
    required: ['code'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const name = optText(o, 'name', { max: 200, allowEmpty: true })?.trim();
    return remoteOf(ctx).connect({ code: text(o, 'code', { max: 200 }), ...(name ? { name } : {}) });
  });
  table.add('remote.name', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Changes the name I propose while my request waits (the other side shows it at once).',
    properties: { name: NAME },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    await remoteOf(ctx).rename(text(o, 'name', { max: 200, allowEmpty: true }));
    return { ok: true as const };
  });
  table.add('remote.confirm', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'An agent\'s request (status \'confirm\'): the person\'s yes; the request goes on.',
    properties: {},
  } }, (_params, ctx) => remoteOf(ctx).confirm());
  table.add('remote.cancel', { agent: 'setup', secure: true, params: { type: 'object', description: 'Owner: cancels this device\'s open request, or closes its last outcome.', properties: {} } }, (_params, ctx) => { remoteOf(ctx).cancel(); return { ok: true as const }; });
  table.add('remote.decide', {
    agent: (p) => p.accept === true ? { kind: 'person', always: true } : { kind: 'person' },
    secure: true, params: {
    type: 'object',
    description: 'Owner: accept or decline a request waiting here or on another device (`via`). Accept names the device (`name`); a Company ID join names the person – an existing one (`personId` here, or `user`, their number) or a new one (`newPerson`: name, title, managerId, role); a phone that pairs again may end its older rows (`replace`).',
    properties: {
      id: { type: 'string', maxLength: 40 },
      accept: { type: 'boolean' },
      name: { type: ['string', 'null'], maxLength: 60 },
      user: { type: ['integer', 'null'], minimum: 1 },
      personId: { type: ['string', 'null'], maxLength: 80 },
      newPerson: { type: ['object', 'null'] },
      replace: { type: ['boolean', 'null'] },
    },
    required: ['id', 'accept'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    const { id, accept, ...naming } = readDecide(params, true);
    // The declaration checks named and unnamed owner sessions; require a secure person session here too.
    if (accept && (!ctx.secure || !ctx.scope || !isPersonScope(ctx.scope))) {
      throw new WorkforceError('forbidden', 'Accept the device in a secure person session on the device holding the request.');
    }
    await remoteOf(ctx).decide(id, accept, naming);
    return { ok: true as const };
  });
  table.add('remote.qr', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: the Company ID and My ID with their QR codes (absent until this device has them).',
    properties: {},
  } }, async (_params, ctx) => {
    const remote = remoteOf(ctx);
    await remote.keyReady?.(); // 5.1.7: no empty QR while only the keychain was slow – the stored key is loaded again first
    const { companyId, myId } = remote.ids();
    const qr = ctx.extras.pwa;
    const of = async (code: string | undefined) => (code ? { code, url: codeLink(code), qrDataUrl: qr ? await qr.qr(codeLink(code)) : '' } : undefined);
    const [company, me] = await Promise.all([of(companyId), of(myId)]);
    return { ...(company ? { companyId: company } : {}), ...(me ? { myId: me } : {}) };
  });
  table.add('remote.newCompanyId', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner on a CEO\'s device: a new Company ID (for someone who left on bad terms) – every device takes the new key.',
    properties: {},
  } }, async (_params, ctx) => ({ companyId: await remoteOf(ctx).newCompanyId() }));
}
