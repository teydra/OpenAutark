// RPC handlers: pairing devices to the company (Settings › Devices; identity-sync §3.4, P5 30.11.2026) – this device's
// codes and requests, "Enter a code" (a Company ID or My ID), the other device's 4 digits after a typed one
// (remote.checkCode) and whom this device joins as (remote.joinAs), the look before a new company is made here for a code
// (remote.find, CEO 18.12.2026 – "+" › Connect to an existing company), deciding requests waiting here or on another device
// (accept or decline only – CEO 17.12.2026: the joining side picks its person), the codes' QR, and a new Company ID (a
// CEO's device).
// The owner and the owner's phone on a secure transport, so Settings › Devices on the phone is the device's. Accept takes the
// code the joining device shows, typed by the person; an agent accepts with devices.decide (rpc/join-codes.ts, 2.1.82).
// Whether other devices may ask at all is settings.devices.findable (settings.json).
// Owns: param checks. Never: request logic, or returning keys or session secrets.

import { WorkforceError } from '../../../shared/errors.ts';
import { codeLink, isCompanyQr, readPairCode } from '../../../shared/company/index.ts';
import { readQr } from '../../../shared/link/find/links.ts';
import { fingerprintOf, fromB64url } from '../../devices/keys.ts';
import { heldBy, WITH_ANOTHER_USER } from '../../remote/already-here.ts';
import { approvedPhone, linkProfile, markedPhone, takePhone } from '../../remote/profile-phone.ts';
import { takeWish } from '../../person/line-ticket.ts';
import { approvedPc, followHere, isSibling, takeFollow, takePc } from '../../remote/profile-pc.ts';
import { readDecide } from '../../remote/shown.ts';
import { refuseBlindAccept, refuseUnseenCode } from '../join-codes.ts';
import { ownWord } from '../own-word.ts';
import { companyWithCode } from '../../root/companies.ts';
import { sameUser } from '../../root/local-users.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { input, optBool, optText, pairLine, text } from '../params.ts';
import type { HandlerContext, HandlerTable, MethodSpec } from '../table.ts';

const NAME = { type: ['string', 'null'], maxLength: 200 };
/** How long remote.find waits for each company running here to say its codes. */
const CODES_MS = 3_000;

/** The folder a refusal of remote.find names to this caller: one of this company's own user to everyone, another user's only
 * to the person at this PC. Undefined: the refusal leaves the field out (null is the first folder). */
function folderFor({ scope, services }: Pick<HandlerContext, 'scope' | 'services'>, id: string | null | undefined): string | null | undefined {
  if (id === undefined || sameUser(services.host.app, id)) return id;
  return scope.kind === 'owner' && isPersonScope(scope) ? id : undefined;
}

/** Is `line` (pairLine) a code of this very company: its ID or this person's, and with a link its key too – two companies can
 * have the same nine digits –, or the QR code of this device? */
function isOwn(line: string, extras: Pick<HandlerContext['extras'], 'remote' | 'company'>): boolean {
  const { remote } = extras;
  if (isCompanyQr(line)) {
    const device = remote.deviceKey?.();
    return device !== undefined && fingerprintOf(fromB64url(device)) === Buffer.from(readQr(line)!.fingerprint).toString('hex');
  }
  const { digits, company } = readPairCode(line);
  const { companyId, myId } = remote.ids();
  return (!company || company === extras.company.keys.pub()) && (digits === companyId || digits === myId);
}

export function register(table: HandlerTable): void {
  table.add('remote.state', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: this device (name, codes, numbers, findable), the devices asking here, and this device\'s own request.',
    properties: { codes: { type: 'boolean', description: 'false: the caller shows no codes, so this device does not start listening for others.' } },
  } }, (params, ctx) => {
    const { remote } = ctx.extras;
    if (optBool(input(params ?? {}), 'codes') !== false) remote.codesShown(); // 11.12.2026: the codes are on screen – the linking window
    return remote.state();
  });
  table.add('remote.find', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: is the company this code names not on this PC already? Asks nobody to accept ("+" › Connect to an existing company, before a new company is made here).',
    properties: { code: { type: 'string', maxLength: 200 } },
    required: ['code'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    const { remote } = ctx.extras;
    const { app } = ctx.services.host;
    const line = pairLine(input(params), 'code');
    await remote.keyReady();
    // each refusal names the folder that holds the company (folderFor), so the asking window can say whose it is
    if (isOwn(line, ctx.extras)) throw new WorkforceError('conflict', 'This is your own code: it lets others join you. Enter the code the other side shows.', { details: { heldBy: heldBy(app) } });
    const here = await companyWithCode(app, line, { signal: ctx.signal, timeoutMs: CODES_MS });
    if (here) {
      const folder = folderFor(ctx, here.id);
      throw new WorkforceError('conflict', sameUser(app, here.id) ? `${here.label} is on this PC already. Open it from the menu at the company name.` : WITH_ANOTHER_USER, folder === undefined ? {} : { details: { heldBy: folder } });
    }
    if (isCompanyQr(line)) return { ok: true as const }; // it names no company: whether it is here already shows once somebody there said yes
    const { digits, company } = readPairCode(line);
    await remote.find(digits, company ? { company } : {}, (held) => folderFor(ctx, heldBy(app, held)));
    return { ok: true as const };
  });
  table.add('remote.connect', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: "Enter a code" – a Company ID or My ID (or the QR\'s link); `name`: the name I propose for my person (Company ID).',
    properties: { code: { type: 'string', maxLength: 200 }, name: NAME },
    required: ['code'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const name = optText(o, 'name', { max: 200, allowEmpty: true })?.trim();
    return ctx.extras.remote.connect({ code: text(o, 'code', { max: 200 }), ...(name ? { name } : {}) });
  });
  table.add('remote.joinAs', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: whom this device joins as (a Company ID request) – one of the company\'s people it lists, or a new person\'s name.',
    properties: { name: NAME },
    required: ['name'],
    additionalProperties: false,
  } }, (params, ctx) => ctx.extras.remote.joinAs(text(input(params), 'name', { max: 200 })));
  table.add('remote.confirm', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'An agent\'s request (status \'confirm\'): the person\'s yes; the request goes on.',
    properties: {},
  } }, (_params, ctx) => ctx.extras.remote.confirm());
  table.add('remote.checkCode', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'The person only: the 4-digit code an older other device shows, after a typed Company ID or My ID. The right one lets the request go on, the third wrong one ends it.',
    properties: { code: { type: 'string', maxLength: 20 } },
    required: ['code'],
    additionalProperties: false,
  } }, (params, ctx) => {
    refuseUnseenCode(ctx.scope);
    return ctx.extras.remote.check(text(input(params), 'code', { max: 20 }));
  });
  table.add('remote.cancel', { agent: 'setup', secure: true, params: { type: 'object', description: 'Owner: cancels this device\'s open request, or closes its last outcome.', properties: {} } }, (_params, ctx) => { ctx.extras.remote.cancel(); return { ok: true as const }; });
  const internal: MethodSpec = { agent: 'open', secure: true, params: {
    type: 'object', properties: { ticket: { type: 'string', maxLength: 64 }, folder: { type: 'string', maxLength: 100 } },
    required: ['ticket', 'folder'], additionalProperties: false,
  } };
  table.add('profiles.takePhone', internal, ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    return takePhone(ticket, folder);
  });
  // linkPhone: an Accept chose this company; linkLater: the person tapped it on the phone, so the stricter checks must run
  for (const method of ['profiles.linkPhone', 'profiles.linkLater'] as const) table.add(method, internal, async ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    // the slow part first: the ticket is redeemed last, when the issuer still knows whether the phone wants this
    if (!await ctx.extras.remote.keyReady()) throw new WorkforceError('unavailable', 'This company cannot open its key yet.');
    const { phone, later, about, was } = await approvedPhone(ctx.services.host.app, ticket, folder);
    if (was || (method === 'profiles.linkLater') !== Boolean(later)) throw new WorkforceError('forbidden', 'This company cannot link the phone.');
    const grant = await ctx.extras.remote.linkPhone(phone, later, about);
    return grant ? { grant } : { grant: null, held: true as const }; // the phone holds this company already (22.12.2026): no second row
  });
  // markPhone (22.12.2026): a phone linked in a sibling company said which device it is; it admits nothing (devices/one-entry.ts)
  table.add('profiles.markPhone', internal, async ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    if (!await ctx.extras.remote.keyReady()) throw new WorkforceError('unavailable', 'This company cannot open its key yet.');
    const { key, mark, was } = markedPhone(await approvedPhone(ctx.services.host.app, ticket, folder));
    ctx.extras.company.marked(key, mark, was);
    return { ok: true as const };
  });
  // the person's other PC (remote/profile-pc.ts): takePc/linkPc admit the new folder it made at a tap, takeFollow/followPc join one here
  table.add('profiles.takePc', internal, ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    return takePc(ticket, folder);
  });
  for (const method of ['profiles.linkPc', 'profiles.repeatPc'] as const) table.add(method, internal, async ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    if (!await ctx.extras.remote.keyReady()) throw new WorkforceError('unavailable', 'This company cannot open its key yet.');
    const approval = await approvedPc(ctx.services.host.app, ticket, folder);
    if ((method === 'profiles.repeatPc') !== Boolean(approval.repeat)) throw new WorkforceError('forbidden', 'This company cannot link the PC.');
    return ctx.extras.remote.linkPc(approval);
  });
  const asked: MethodSpec = { agent: 'open', secure: true, params: {
    type: 'object',
    properties: {
      folder: { type: 'string', maxLength: 100 },
      person: { type: 'string', maxLength: 200 },
      device: {
        type: 'object',
        properties: { kind: { type: 'string', enum: ['pc', 'phone'] }, name: { type: 'string', maxLength: 200 }, key: { type: 'string', maxLength: 64 }, mark: { type: 'string', maxLength: 64 } },
        required: ['kind', 'name'], additionalProperties: false,
      },
    },
    required: ['folder', 'person', 'device'], additionalProperties: false,
  } };
  // asked before this company is offered to a device of the person (remote/company-offers.ts): it admits nothing, that takes a link's ticket
  table.add('profiles.standing', asked, async ({ folder, person, device }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    if (!isSibling(ctx.services.host.app, folder)) throw new WorkforceError('forbidden', 'This company cannot link the device.');
    return (await ctx.extras.remote.keyReady() && ctx.extras.remote.standing(person, device, { vouched: true })) || {};
  });
  // a device its person removes in a sibling company leaves this one too (remote/remove-elsewhere.ts): asked first, then with that company's ticket
  table.add('profiles.holds', asked, async ({ folder, person, device }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    if (!isSibling(ctx.services.host.app, folder)) throw new WorkforceError('forbidden', 'This company does not say that.');
    if (!await ctx.extras.remote.keyReady()) throw new WorkforceError('unavailable', 'This company cannot open its key yet.');
    return { live: ctx.extras.elsewhere.holds(person, device) };
  });
  table.add('profiles.takeRemoval', internal, ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    return ctx.extras.elsewhere.take(ticket, folder);
  });
  table.add('profiles.removeDevice', internal, async ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    if (!await ctx.extras.remote.keyReady()) throw new WorkforceError('unavailable', 'This company cannot open its key yet.');
    await ctx.extras.elsewhere.removeHere(ticket, folder);
    return { ok: true as const };
  });
  table.add('profiles.takeFollow', { agent: 'open', secure: true, params: {
    type: 'object', properties: { ticket: { type: 'string', maxLength: 64 }, folder: { type: 'string', maxLength: 100 }, device: { type: 'object' }, half: { type: 'object' } },
    required: ['ticket', 'folder', 'device'], additionalProperties: false,
  } }, ({ ticket, folder, device, half }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    return takeFollow(ticket, folder, device, half);
  });
  table.add('profiles.followPc', internal, async ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    const app = ctx.services.host.app;
    return ctx.extras.remote.followed((device) => followHere(app, ticket, folder, device, undefined, (key) => ctx.services.personCompanies?.half(key)), app.dataDir);
  });
  // No caller supplies a device or a grant. Only an outstanding ticket can name either.
  table.add('profiles.handOver', internal, ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner' || ctx.scope.guest !== undefined || !ctx.services.loadHolder) throw new WorkforceError('forbidden', 'Local runtimes only.');
    return ctx.services.loadHolder.admit(ctx.extras.remote, ticket, folder);
  });
  table.add('profiles.takeLoad', internal, ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner' || ctx.scope.guest !== undefined || !ctx.services.loadHolder) throw new WorkforceError('forbidden', 'Local runtimes only.');
    return ctx.services.loadHolder.take(ticket, folder);
  });
  table.add('profiles.undoLoad', internal, ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner' || ctx.scope.guest !== undefined || !ctx.services.loadHolder) throw new WorkforceError('forbidden', 'Local runtimes only.');
    ctx.services.loadHolder.undo(ticket, folder);
    return { ok: true };
  });
  // the lines between the person's own devices (person/line-ticket.ts): useLine lends them, takeLine says for what; My ID off: neither does anything
  table.add('profiles.useLine', internal, async ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    return await ctx.services.ownDevices?.lend(ticket, folder) ?? { not: true as const };
  });
  table.add('profiles.takeLine', internal, ({ ticket, folder }, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Local runtimes only.');
    return takeWish(ticket, folder);
  });
  table.add('remote.decide', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: accept or decline a request waiting here or on another device (`via`). A row with `typed` takes two steps: `digits` – an accept with the four digits answers next: accept, and the row then says who asks; `accept` – an accept without a code lets it in, with `name` where it named nobody. Any other accept needs `code`, the 4 or 8 digits the joining device shows; the third wrong one declines the request. The joining device names its person itself; a phone that pairs again may end its older rows (`replace`). `as`: the row\'s own `as` – refused when who joins has changed since.',
    properties: {
      id: { type: 'string', maxLength: 40 },
      accept: { type: 'boolean' },
      code: { type: 'string', maxLength: 20 },
      folders: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 50 },
      replace: { type: ['boolean', 'null'] },
      as: { type: 'string', maxLength: 200 },
      name: { type: 'string', maxLength: 80 },
    },
    required: ['id', 'accept'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    const { folders, ...decision } = params;
    const { id, accept, ...naming } = readDecide(decision);
    refuseBlindAccept(ctx.scope, accept); // an agent accepts with devices.decide: from a wf this only declines
    if (folders?.length && (ctx.scope.kind !== 'owner' || !ctx.scope.desktop)) throw new WorkforceError('forbidden', 'Link a profile on its PC.');
    const app = ctx.services.host.app;
    // Only a phone gets the chosen companies with its Accept (requests.ts); a PC adds them itself once it is in (remote/company-offers.ts)
    const phone = ctx.extras.remote.state().incoming.find((request) => request.id === id)?.deviceKind === 'phone';
    const localPhone = phone && ctx.scope.kind === 'owner' && ctx.scope.desktop;
    const next = await ctx.extras.remote.decide(id, accept, { ...naming, ...(accept && ownWord(ctx) ? { byHand: true, ...(localPhone ? { localPhone: true } : {}) } : {}), ...(folders?.length && phone ? { accountLink: linkProfile(app, folders, (input) => ctx.services.host.openCompany!(input)) } : {}) });
    return { ok: true as const, ...(next ? { next } : {}) };
  });
  // 2.1.87: join codes for a device with nobody at it (a cloud PC) – an Accept given ahead, answered by this device only
  table.add('remote.invite', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner: a single-use join code (30 minutes) for a PC with nobody at it; `role` worker (default, a CEO\'s device: a member person of its own) or own (one more device of this device\'s person). The code is in this answer only.',
    properties: { name: { type: 'string', maxLength: 60 }, role: { type: 'string', enum: ['worker', 'own'] } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const name = optText(o, 'name', { max: 60, allowEmpty: true })?.trim();
    const role = o.role === 'own' || o.role === 'worker' ? o.role : undefined;
    return ctx.extras.remote.invite({ ...(name ? { name } : {}), ...(role ? { role } : {}) });
  });
  table.add('remote.invites', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: the join codes made here – open, used, expired or revoked in the last day (never the code itself).',
    properties: {},
  } }, (_params, ctx) => ctx.extras.remote.invites());
  table.add('remote.revokeInvite', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Owner: takes a join code back (its id), or every open one ("all").',
    properties: { id: { type: 'string', maxLength: 40 } },
    required: ['id'],
    additionalProperties: false,
  } }, (params, ctx) => ({ revoked: ctx.extras.remote.revokeInvite(text(input(params), 'id', { max: 40 })) }));
  table.add('remote.qr', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: the Company ID with a QR code that lets one device ask (half an hour), and My ID with its QR code; absent until this device has them. With `code`: only whether that is a code of this company, and no QR code opens.',
    properties: { code: { type: 'string', maxLength: 200 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const { remote, pwa, company: { keys } } = ctx.extras;
    await remote.keyReady(); // 5.1.7: no empty QR while only the keychain was slow – the stored key is loaded again first
    const asked = params as { code?: unknown } | undefined;
    if (asked?.code !== undefined) return { sameCompany: isOwn(pairLine(input(params), 'code'), ctx.extras) };
    const { companyId, myId } = remote.ids();
    const text = await remote.qrText?.(); // the way without the server; without it, as in a test, the old link
    const of = async (code: string | undefined, scan?: string) => {
      const url = scan ?? (code && codeLink(code, keys.pub()));
      return code && url ? { code, url, qrDataUrl: await pwa.qr(url) } : undefined;
    };
    const [company, me] = await Promise.all([of(companyId, text), of(myId)]);
    return { ...(company ? { companyId: company } : {}), ...(me ? { myId: me } : {}) };
  });
  table.add('remote.newCompanyId', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner on a CEO\'s device: a new Company ID (for someone who left on bad terms) – every device takes the new key.',
    properties: {},
  } }, async (_params, ctx) => {
    const companyId = await ctx.extras.remote.newCompanyId();
    return companyId ? { companyId } : { pending: true as const };
  });
}
