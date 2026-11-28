// RPC handlers: linked devices and phones (list, rename, remove), the live screen
// preview and the person's computer-use Stop / Resume.
// Owns: param checks and scope rules. computer.activity/stop/resume to every paired device
// ('todo'); B-084 (D6): devices.list/rename/revoke also to the owner's phone on a secure transport ('settings' + secure,
// as remote.*) – Sicher-Runde 19.11.2026 devices.wake too (Wake on a PC whose app is closed, wake.ts); devices.bye answers
// main's own link only (the goodbye before a deliberate stop, away.ts, and the wake helper's file for main to start it –
// pinning my own PCs and phones, wake.ts).
// Everything else (computer.preview) is owner-only.
// Never: implements mesh/PWA behaviour.

import { WorkforceError } from '../../../shared/errors.ts';
import { bad, id, input, onlyKeys, optId, optNum, optOneOf, text } from '../params.ts';
import { computerActivityOf } from '../../computer/activity.ts';
import { callerDeviceName } from '../device-name.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import type { MeshApi } from '../extras.ts';
import { AWAY_REASONS } from '../../devices/away.ts';
import type { DeviceMesh } from '../../devices/mesh.ts';
import { writeWakeFile } from '../../devices/wake.ts';
import { currentWakeFile } from '../../devices/wake-keeper.ts';
import { fromMain } from './security.ts';

/** B-084 (D6): device administration for my phone on a secure transport, like the PC. */
const DEVICE_ADMIN = { capability: 'settings', secure: true } as const;

/** The mesh behind extras.mesh (compose/network.ts passes core.mesh): its goodbye and wake. */
const meshOf = (ctx: HandlerContext) => ctx.extras.mesh as MeshApi & Partial<Pick<DeviceMesh, 'bye' | 'wake'>>;

/** devices.bye: the goodbye to every live link, then the wake helper's file (written fresh, or removed when nobody could wake this PC). */
async function bye(params: unknown, ctx: HandlerContext): Promise<{ ok: true; sleeper: boolean }> {
  if (!fromMain(ctx.scope)) throw new WorkforceError('forbidden', "devices.bye is the desktop app's own step right before it stops.");
  const o = input(params);
  onlyKeys(o, ['reason']);
  const reason = optOneOf(o, 'reason', AWAY_REASONS) ?? bad('reason', 'quit, update or session-end');
  await meshOf(ctx).bye?.(reason);
  const s = ctx.services;
  const written = writeWakeFile(s.paths.data, currentWakeFile(s)); // W: my phones wake it too; 0.3.19: none while "Wake while closed" is off
  return { ok: true, sleeper: reason === 'quit' && written };
}

export function register(table: HandlerTable): void {
  // ---------------------------------------------------------------- linked devices
  table.add('devices.list', (_params, ctx) => ctx.services.devices.list(), DEVICE_ADMIN);
  table.add('devices.rename', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['id', 'name']);
    return ctx.extras.mesh.rename(id(o), text(o, 'name', { max: 60 }));
  }, DEVICE_ADMIN);
  table.add('devices.revoke', async (params, ctx) => {
    const deviceId = id(input(params));
    const device = ctx.services.devices.list().find((entry) => entry.id === deviceId);
    if (!device) throw new WorkforceError('not_found', 'Device not found.');
    // Phones hold device tokens: those end too.
    if (device.kind === 'phone' || device.kind === 'browser') ctx.extras.pwa.revoke(deviceId);
    else ctx.extras.mesh.revoke(deviceId);
    return { ok: true };
  }, DEVICE_ADMIN);
  table.add('devices.bye', (params, ctx) => bye(params, ctx));
  table.add('devices.wake', async (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['id']);
    const wake = meshOf(ctx).wake;
    if (!wake) throw new WorkforceError('unavailable', 'Waking PCs is not available on this PC.');
    await wake.call(ctx.extras.mesh, id(o));
    return { ok: true };
  }, DEVICE_ADMIN);

  // ---------------------------------------------------------------- computer use
  table.add('computer.preview', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['deviceId', 'display']);
    return ctx.extras.computer.preview({ deviceId: optId(o, 'deviceId'), display: optNum(o, 'display', { min: 0, max: 16 }) });
  });
  table.add('computer.activity', (_params, ctx) => computerActivityOf(ctx.services).current(), { capability: 'todo' });
  table.add('computer.stop', (_params, ctx) => computerActivityOf(ctx.services).stop(callerDeviceName(ctx)), { capability: 'todo' });
  table.add('computer.resume', (_params, ctx) => computerActivityOf(ctx.services).resume(), { capability: 'todo' });
}
