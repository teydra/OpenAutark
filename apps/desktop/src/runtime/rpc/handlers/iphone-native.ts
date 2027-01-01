// iPhone control is switched on by the person, never by an agent; the owner's own devices share one tier, as for devices.setSecurity.
// Owns: the RPC entrance. Never: agent access to turning phone use on, or remote setup of another person's PC.
import '../../../shared/api/methods-iphone-native.ts';
import '../../iphone-native/wire.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { IphoneSetupAction } from '../../../shared/api/methods-iphone-native.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { input, text, optText } from '../params.ts';
const service = (ctx: HandlerContext) => {
  if (!ctx.services.iphoneNative) throw new WorkforceError('unavailable', 'Native iPhone control is not available on this PC.');
  return ctx.services.iphoneNative;
};
const device = { type: 'string', minLength: 1, maxLength: 128 };
export function register(table: HandlerTable): void {
  table.add('iphoneNative.state', { agent: 'person', secure: true, params: { type: 'object', properties: { device }, required: ['device'], additionalProperties: false } }, (params, ctx) => service(ctx).view(params.device));
  table.add('iphoneNative.setup', { agent: 'person', secure: true, params: { type: 'object', properties: { device,
    action: { type: 'string', enum: ['check', 'select', 'enable', 'disable', 'wifi', 'remove'] }, udid: { type: 'string', maxLength: 64 } }, required: ['device', 'action'], additionalProperties: false } }, (params, ctx) => {
    const p = input(params);
    return service(ctx).setup(text(p, 'device', { max: 128 }), text(p, 'action', { max: 20 }) as IphoneSetupAction, optText(p, 'udid', { max: 64 }), ctx.signal);
  });
}
