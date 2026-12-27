// RPC handlers: the sign-in of a plan's CLI (accounts.login, and what a phone answers with: loginCode, loginReturn, pendingLogin, cancelLogin) –
// registered by handlers/providers.ts, whose accounts.add hands its sign-in page on the same way (openOnPc, awayAsk).
// Owns: param checks for these methods, and where a sign-in page opens. B-091: from a device a sign-in is "away": the person
// finishes it on the phone (`code`/`paste`/`confirm`; nothing opens on the PC) and accounts.loginCode hands the code the page showed to
// it. 2.1.110: a phone app that can take the page's answer itself asks with `returns`, hands that answer over with
// accounts.loginReturn and finds the sign-in it started again with accounts.pendingLogin. 3.1.93: the X on the sheet there is
// accounts.cancelLogin.
// Never: logs or echoes a sign-in page, a code or an answer.

import { GLOBAL_SPACE } from '../../../shared/api/workspace-browser.ts';
import { RETURN_QUERY_MAX } from '../../../shared/model/sign-in-return.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { bad, id, input, notFound, optBool, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

/**
 * A sign-in a phone started: the page the CLI printed opens as a tab in this PC's own pane (global) – the phone mirrors
 * that pane and works in it, and the provider's callback reaches this PC's localhost. The owner's window opens it itself.
 * B-091: an away sign-in (`code`, `paste`, `confirm` or `returns`) finishes on the phone itself – nothing opens on the PC.
 */
export async function openOnPc<T>(ctx: HandlerContext, result: T): Promise<T> {
  if (ctx.scope.kind !== 'device') return result;
  const page = result as { url?: unknown; signInUrl?: unknown; code?: unknown; paste?: unknown; confirm?: unknown; returns?: unknown } | undefined;
  if (page?.code || page?.paste || page?.confirm || page?.returns) return result;
  const url = page?.url ?? page?.signInUrl;
  const sideBrowser = ctx.services.host?.sideBrowser;
  if (typeof url !== 'string' || !/^https?:\/\//.test(url) || !sideBrowser) return result;
  try {
    await sideBrowser({ action: 'open', url, newTab: true, show: true, space: GLOBAL_SPACE, agent: { id: 'human', name: 'Sign-in' } });
  } catch (error) {
    ctx.services.log.warn('sign-in page not opened on the PC', { error: String((error as Error)?.message ?? error).slice(0, 200) });
  }
  return result;
}

/** The device a call comes from, whichever scope it has; none: this PC's own window or a program here. */
const deviceOf = ({ scope }: HandlerContext): string | undefined => ('deviceId' in scope ? scope.deviceId : undefined);

/**
 * 2.1.110: which phone asks for a sign-in, and whether its app can take the page's answer itself (`returns`). 2.1.101: whether it is
 * the phone this runtime runs in (`inside`): the page's answer then reaches the CLI by itself, in any browser there.
 */
export function awayAsk(ctx: HandlerContext, o: Record<string, unknown>): { returns?: true; inside?: true; device?: string } {
  const device = deviceOf(ctx);
  if (device === undefined) return {};
  const returns = ctx.scope.kind === 'device' && optBool(o, 'returns');
  return { ...(returns ? { returns: true as const } : {}), ...(ctx.services.devices?.self?.().caps?.onPhone === device ? { inside: true as const } : {}), device };
}

export function registerSignIns(table: HandlerTable): void {
  // B-051 L4: the person's own UI gets the sign-in page the CLI printed (`url`; agent tools never do).
  // B-091: from a device (the phone) the sign-in is "away" – finished there (code/paste/confirm), the code back via accounts.loginCode;
  // 2.1.110: a phone app that asks with `returns` gets a page the person only confirms, its answer back via accounts.loginReturn.
  // 08.12.2026 (Vera): only the person's own call is "asking for the page" – it gets the page and starts the sign-in's wait over; an agent's never does.
  table.add('accounts.login', { agent: 'accounts', secure: true, params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 }, returns: { type: ['boolean', 'null'] } } } }, (params, ctx) => ctx.services.accounts.login(id(input(params)), { page: isPersonScope(ctx.scope), away: ctx.scope.kind === 'device', ...(isPersonScope(ctx.scope) ? { fresh: true } : {}), ...awayAsk(ctx, input(params)) }).then((started) => openOnPc(ctx, started)));
  table.add('accounts.loginCode', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'the code the sign-in page showed the person on their phone, handed to the running away sign-in; ok = the account works now.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, code: { type: ['string', 'null'], maxLength: 4096 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const code = text(o, 'code', { max: 4096 }); // never logged or echoed
    if (/[\u0000-\u001f\u007f]/.test(code)) bad('code', 'a code without control characters');
    return ctx.services.accounts.loginCode?.(id(o), code, deviceOf(ctx)) ?? notFound('Sign-in codes');
  });
  table.add('accounts.loginReturn', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'the answer the sign-in page sent the phone\'s browser back with, handed to the program that waits for it; ok = signed in.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, query: { type: ['string', 'null'], maxLength: RETURN_QUERY_MAX } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return ctx.services.accounts.loginReturn?.(id(o), text(o, 'query', { max: RETURN_QUERY_MAX }), deviceOf(ctx)) ?? notFound('Sign-in answers'); // never logged or echoed
  });
  table.add('accounts.cancelLogin', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'the person closed the sheet of an away sign-in: it ends, unless its answer is already on the way or someone else takes part.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => ctx.services.accounts.cancelLogin?.(id(input(params)), deviceOf(ctx)) ?? notFound('Cancelling a sign-in'));
  table.add('accounts.pendingLogin', { agent: 'open', secure: true, params: { type: 'object', properties: {} } }, (_params, ctx) => (ctx.scope.kind === 'device' ? ctx.services.accounts.pendingLogin?.(ctx.scope.deviceId) : undefined) ?? null);
}
