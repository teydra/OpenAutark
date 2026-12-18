// RPC handlers: pairing devices to the company (Settings › Devices; identity-sync §3.4, P5 30.11.2026) – this device's
// codes and requests, "Enter a code" (a Company ID or My ID) and whom this device joins as (remote.joinAs), deciding
// requests waiting here or on another device (accept or decline only – CEO 17.12.2026: the joining side picks its person),
// the codes' QR, and a new Company ID (a CEO's device).
// The owner and the owner's phone on a secure transport, so Settings › Devices on the phone is the device's.
// Whether other devices may ask at all is settings.devices.findable (settings.json).
// Owns: param checks. Never: request logic, or returning keys or session secrets.

import { WorkforceError } from '../../../shared/errors.ts';
import { codeLink } from '../../../shared/company/index.ts';
import { approvedPhone, hasSiblings, linkProfile, takePhone } from '../../remote/profile-phone.ts';
import { readDecide } from '../../remote/shown.ts';
import { input, optText, text } from '../params.ts';
import type { RemoteApi } from '../extras.ts';
import type { HandlerContext, HandlerTable, MethodSpec } from '../table.ts';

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
  table.add('remote.joinAs', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: whom this device joins as (a Company ID request) – one of the company\'s people it lists, or a new person\'s name.',
    properties: { name: NAME },
    required: ['name'],
    additionalProperties: false,
  } }, (params, ctx) => remoteOf(ctx).joinAs(text(input(params), 'name', { max: 200 })));
  table.add('remote.confirm', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'An agent\'s request (status \'confirm\'): the person\'s yes; the request goes on.',
    properties: {},
  } }, (_params, ctx) => remoteOf(ctx).confirm());
  table.add('remote.cancel', { agent: 'setup', secure: true, params: { type: 'object', description: 'Owner: cancels this device\'s open request, or closes its last outcome.', properties: {} } }, (_params, ctx) => { remoteOf(ctx).cancel(); return { ok: true as const }; });
  const internal: MethodSpec = { agent: 'open', secure: true, params: {
    type: 'object', properties: { ticket: { type: 'string', maxLength: 64 }, folder: { type: 'string', maxLength: 100 } },
    required: ['ticket', 'folder'], additionalProperties: false,
  } };
  table.add('profiles.takePhone', internal, ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    return takePhone(ticket, folder);
  });
  table.add('profiles.linkPhone', internal, async ({ ticket, folder }, ctx) => {
    const remote = remoteOf(ctx);
    if (ctx.scope.kind !== 'owner' || !remote.linkPhone) throw new WorkforceError('forbidden', 'Local runtimes only.');
    const { phone, later } = await approvedPhone(ctx.services.host.app, ticket, folder);
    return { grant: await remote.linkPhone(phone, later) };
  });
  table.add('remote.decide', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: accept or decline a request waiting here or on another device (`via`) – the joining device names its person itself; a phone that pairs again may end its older rows (`replace`).',
    properties: {
      id: { type: 'string', maxLength: 40 },
      accept: { type: 'boolean' },
      folders: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 50 },
      replace: { type: ['boolean', 'null'] },
    },
    required: ['id', 'accept'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    const { folders, ...decision } = params;
    const { id, accept, ...naming } = readDecide(decision);
    if (folders?.length && (ctx.scope.kind !== 'owner' || !ctx.scope.desktop)) throw new WorkforceError('forbidden', 'Link a profile on its PC.');
    const app = ctx.services.host.app;
    // "This company only": the phone hears it with its grant and never asks here for the account's other companies
    const alone = accept && !folders?.length && ctx.scope.kind === 'owner' && ctx.scope.desktop && hasSiblings(app);
    await remoteOf(ctx).decide(id, accept, folders?.length ? { ...naming, accountLink: linkProfile(app, folders, (id) => ctx.services.host.openCompany!({ id })) } : { ...naming, ...(alone ? { alone } : {}) });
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
