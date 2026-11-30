// RPC handlers: pairing devices to the company (Settings › Devices; identity-sync §3.4, P5 30.11.2026) – this device's
// codes and requests, "Enter a code" (a Company ID or My ID), deciding requests waiting here or on another device (Accept
// names the device and, for a Company ID join, the person), the codes' QR, and a new Company ID (a CEO's device).
// The owner and the owner's phone on a secure transport ('settings' + secure), so Settings › Devices on the phone is the PC's.
// Whether other devices may ask at all is settings.devices.findable (settings.json).
// Owns: param checks and the device tier. Never: request logic, or returning keys or session secrets.

import { WorkforceError } from '../../../shared/errors.ts';
import { codeLink } from '../../../shared/company/index.ts';
import { readDecide } from '../../remote/shown.ts';
import { input, onlyKeys, optText, text } from '../params.ts';
import type { RemoteApi } from '../extras.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

/** Device administration for my phone on a secure transport, like the PC. */
const DEVICE_ADMIN = { capability: 'settings', secure: true } as const;

function remoteOf(ctx: HandlerContext): RemoteApi {
  if (!ctx.extras.remote) throw new WorkforceError('unavailable', 'Pairing devices is not available on this device.');
  return ctx.extras.remote;
}

export function register(table: HandlerTable): void {
  table.add('remote.state', 'open', (_params, ctx) => remoteOf(ctx).state(), DEVICE_ADMIN);
  table.add('remote.connect', 'person-secure', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['code', 'name']);
    const name = optText(o, 'name', { max: 200, allowEmpty: true })?.trim();
    return remoteOf(ctx).connect({ code: text(o, 'code', { max: 200 }), ...(name ? { name } : {}) });
  }, DEVICE_ADMIN);
  table.add('remote.name', 'person-secure', async (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['name']);
    await remoteOf(ctx).rename(text(o, 'name', { max: 200, allowEmpty: true }));
    return { ok: true as const };
  }, DEVICE_ADMIN);
  table.add('remote.confirm', 'person-secure', (_params, ctx) => remoteOf(ctx).confirm(), DEVICE_ADMIN);
  table.add('remote.cancel', 'setup', (_params, ctx) => { remoteOf(ctx).cancel(); return { ok: true as const }; }, DEVICE_ADMIN);
  table.add('remote.decide', 'person-secure', async (params, ctx) => {
    const { id, accept, ...naming } = readDecide(params, true);
    await remoteOf(ctx).decide(id, accept, naming);
    return { ok: true as const };
  }, DEVICE_ADMIN);
  table.add('remote.qr', 'open', async (_params, ctx) => {
    const { companyId, myId } = remoteOf(ctx).ids();
    const qr = ctx.extras.pwa;
    const of = async (code: string | undefined) => (code ? { code, url: codeLink(code), qrDataUrl: qr ? await qr.qr(codeLink(code)) : '' } : undefined);
    const [company, me] = await Promise.all([of(companyId), of(myId)]);
    return { ...(company ? { companyId: company } : {}), ...(me ? { myId: me } : {}) };
  }, DEVICE_ADMIN);
  table.add('remote.newCompanyId', 'person-secure', async (_params, ctx) => ({ companyId: await remoteOf(ctx).newCompanyId() }), DEVICE_ADMIN);
}
