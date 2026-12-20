// RPC handlers: a screen's own settings for an agent that asked (shared/model/screen-settings.ts, settings/screens.ts).
// The screen is the connection's (calls.ts callDevice), never a parameter, so no screen takes or answers for another.
// screen.settings is the way in: it finds the screen by its number and asks it; a change is the setup switch's, as settings.update.
// Owns: the param checks and which screen a number means. Never: keeps a value.

import { WorkforceError } from '../../../shared/errors.ts';
import { SCREEN_PROBLEM_CHARS, SCREEN_PROBLEMS_MAX, checkScreenValues } from '../../../shared/model/screen-settings.ts';
import { toolRefusal } from '../../devices/comm-only.ts';
import type { RpcNeed } from '../../security/rpc-needs.ts';
import { answerAsk, askScreen, takeAsk } from '../../settings/screens.ts';
import { input, num, obj, optStrings } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { callDevice } from './calls.ts';

const requestId = { type: 'integer', minimum: 1 } as const;

const changeIsSetup: RpcNeed = (params) => (params.set === undefined || params.set === null ? { kind: 'open' } : { kind: 'switch', capability: 'setup' });

/** The screen with this number in the device list: its key in calls.ts callDevice, and its name. */
function screenOf(ctx: HandlerContext, n: number | undefined): { device: string; name: string } {
  const devices = ctx.services.devices.list();
  const device = n === undefined ? devices.find((one) => one.self) : devices.find((one) => one.n === n && one.revokedAt === undefined && one.status !== 'revoked');
  if (!device && n !== undefined) {
    const screens = devices.filter((one) => one.kind !== 'pc' && one.revokedAt === undefined && one.status !== 'revoked' && one.n !== undefined).map((one) => `${one.n} ${one.name}`);
    throw new WorkforceError('not_found', `No device has the number ${n}. Phones and browsers here: ${screens.join(', ') || 'none'}.`);
  }
  if (device && !device.self && device.kind === 'pc') throw new WorkforceError('bad_request', `${n} ${device.name} is another PC: its own window is asked there – the tools take its number as device, without screen.`);
  const refused = ctx.scope?.kind === 'owner' && ctx.scope.agentId && device && !device.self ? toolRefusal(ctx.services.db, device.id) : undefined;
  if (refused) throw new WorkforceError('forbidden', refused);
  return !device || device.self ? { device: 'pc', name: `Autark's window on ${device?.name ?? 'this PC'}` } : { device: device.id, name: device.name };
}

export function register(table: HandlerTable): void {
  table.add('screen.settings', { agent: changeIsSetup, params: {
    type: 'object', description: 'The settings one screen keeps for itself (text sizes, phone audio, "Hey Autark"), after changing the ones in `set`.',
    properties: {
      screen: { type: ['integer', 'null'], minimum: 1, description: 'A phone\'s or browser\'s number; none: this PC\'s window.' },
      set: { type: ['object', 'null'] },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params ?? {});
    const set = o.set === undefined || o.set === null ? undefined : checkScreenValues(obj(o, 'set'));
    if (set && 'error' in set) throw new WorkforceError('bad_request', set.error);
    const screen = screenOf(ctx, o.screen === undefined || o.screen === null ? undefined : num(o, 'screen', { min: 1 }));
    return { screen: screen.name, ...await askScreen(ctx.services, { ...screen, set: set?.values ?? null }, ctx.signal) };
  });
  table.add('screen.take', { agent: 'open', params: {
    type: 'object', description: 'What a screen.ask wants of this screen\'s own settings; only for the screen it asks.',
    properties: { requestId }, required: ['requestId'], additionalProperties: false,
  } }, (params, ctx) => takeAsk(ctx.services, num(input(params), 'requestId', { min: 1 }), callDevice(ctx).key));
  table.add('screen.answer', { agent: 'open', params: {
    type: 'object', description: 'This screen\'s own settings as they are now, for the screen.ask it took.',
    properties: {
      requestId, values: { type: 'object' },
      problems: { type: ['array', 'null'], maxItems: SCREEN_PROBLEMS_MAX, items: { type: 'string', maxLength: SCREEN_PROBLEM_CHARS } },
    },
    required: ['requestId', 'values'], additionalProperties: false,
  } }, (params, ctx) => {
    const device = callDevice(ctx);
    const o = input(params);
    const checked = checkScreenValues(obj(o, 'values'));
    if ('error' in checked) throw new WorkforceError('bad_request', checked.error);
    const problems = optStrings(o, 'problems', { maxItems: SCREEN_PROBLEMS_MAX, max: SCREEN_PROBLEM_CHARS });
    return { taken: answerAsk(ctx.services, num(o, 'requestId', { min: 1 }), device.key, { values: checked.values, ...(problems?.length ? { problems } : {}) }) };
  });
}
