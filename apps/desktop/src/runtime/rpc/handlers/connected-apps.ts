// apps.* manages the connectors in <data>/connectors through named operations only. A connected device must be on a secure
// transport (every method is 'device-secure'): the owner's phone there reaches every setting (16.11.2026), the local command
// servers, a mailbox's removal and an app's sign-in page included – Einfach-Runde 2 (30.11.2026): no narrower device is left
// to tell apart, so no handler checks more than its method's `who`.
// Owns: parameter checks and scope rules. Never: connector business logic or secret values in an answer/log.

import { WorkforceError } from '../../../shared/errors.ts';
import '../../../shared/api/methods-apps.ts';
import { APP_ID_PATTERN } from '../../../shared/model/apps.ts';
import '../../contracts/apps.ts';
import type { AppsService } from '../../contracts/apps.ts';
import { isPersonScope, trustsCaller } from '../../security/rpc-guard.ts';
import { bad, input, onlyKeys } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

type Transport = 'http' | 'stdio' | 'mail';

function target(o: Record<string, unknown>): { id: string; name: string; transport: Transport } {
  const { id, name, transport } = o;
  if (typeof id !== 'string' || !APP_ID_PATTERN.test(id) || typeof name !== 'string' || !name.trim() ||
      (transport !== 'http' && transport !== 'stdio' && transport !== 'mail')) {
    bad('target', 'a connector id, name and transport');
  }
  return { id, name, transport };
}

function appsOf(ctx: HandlerContext): AppsService {
  const service = ctx.services.apps;
  if (!service) throw new WorkforceError('unavailable', 'Connected apps are not available yet.', { details: { service: 'apps' } });
  return service;
}

function addEntries(params: unknown): Array<{ name: string; entry: Record<string, unknown> }> {
  const o = input(params);
  onlyKeys(o, ['entries']);
  if (!Array.isArray(o.entries) || o.entries.length > 40) bad('entries', 'a connector list of at most 40 entries');
  return o.entries.map((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) bad('entries', 'name and entry pairs');
    const pair = value as Record<string, unknown>;
    onlyKeys(pair, ['name', 'entry']);
    if (typeof pair.name !== 'string' || !pair.entry || typeof pair.entry !== 'object' || Array.isArray(pair.entry)) bad('entries', 'name and entry pairs');
    return { name: pair.name, entry: pair.entry as Record<string, unknown> };
  });
}

export function register(table: HandlerTable): void {
  table.add('apps.list', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Every connector with its state (no tokens, no header or env values).',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    return appsOf(ctx).list();
  });

  table.add('apps.reconnect', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'Connects again; an MCP server that needs a sign-in opens it in the system browser (\'waiting\').',
    properties: { id: { type: ['string', 'null'] }, name: { type: ['string', 'null'] }, transport: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    if (typeof o.id !== 'string' || !APP_ID_PATTERN.test(o.id)) bad('id', 'an app id');
    // A device must repeat the visible tuple; slug IDs can move when colliding connectors change.
    const expected = ctx.scope.kind === 'device' ? target(o)
      : typeof o.name === 'string' && (o.transport === 'http' || o.transport === 'stdio' || o.transport === 'mail') ? target(o) : undefined;
    return appsOf(ctx).reconnect(o.id, expected);
  });

  table.add('apps.setEnabled', { agent: 'accounts', secure: true, params: {
    type: 'object',
    properties: {
      id: { type: ['string', 'null'] },
      name: { type: ['string', 'null'] },
      transport: { type: ['string', 'null'] },
      enabled: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const selected = target(o);
    if (typeof o.enabled !== 'boolean') bad('enabled', 'a boolean');
    appsOf(ctx).mutate({ kind: 'setEnabled', ...selected, enabled: o.enabled });
  });

  table.add('apps.remove', { agent: 'accounts', secure: true, params: {
    type: 'object',
    properties: { id: { type: ['string', 'null'] }, name: { type: ['string', 'null'] }, transport: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const selected = target(o);
    // Removing a mailbox drops its DNC binding (allowMailRemoval: the owner's own click, or their phone's on a secure transport).
    appsOf(ctx).mutate({ kind: 'remove', ...selected, ...(selected.transport === 'mail' ? { allowMailRemoval: true } : {}) });
  });

  table.add('apps.setToken', { agent: 'accounts', secure: true, params: {
    type: 'object',
    properties: {
      id: { type: ['string', 'null'] },
      name: { type: ['string', 'null'] },
      transport: { type: ['string', 'null'] },
      secretId: { type: ['string', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const selected = target(o);
    if (selected.transport !== 'http' || typeof o.secretId !== 'string') bad('target', 'an HTTP connector and secret id');
    appsOf(ctx).mutate({ kind: 'setToken', id: selected.id, name: selected.name, transport: 'http', secretId: o.secretId });
  });

  table.add('apps.mailSignIn', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'Signs a mailbox in with its Google or Microsoft account in the system browser; answers the vault id of the sign-in.',
    properties: { kind: { type: ['string', 'null'] }, address: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    if (o.kind !== 'google' && o.kind !== 'microsoft') bad('kind', '"google" or "microsoft"');
    if (typeof o.address !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(o.address.trim())) bad('address', 'an email address');
    const service = appsOf(ctx);
    if (!service.mailSignIn) throw new WorkforceError('unavailable', 'Mail sign-in is not available here.');
    return service.mailSignIn(o.kind, o.address.trim());
  });

  table.add('apps.validateAdd', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Preflight the entire MCP batch before the UI stores any pasted secrets. Writes and connects nothing.',
    properties: { entries: { type: ['array', 'null'] } },
  } }, (params, ctx) => {
    const entries = addEntries(params);
    return appsOf(ctx).validateAdd(entries);
  });
  table.add('apps.add', { agent: 'accounts', secure: true, params: { type: 'object', properties: { entries: { type: ['array', 'null'] } } } }, (params, ctx) => {
    const entries = addEntries(params);
    // 3.1.138: the person's own add (their window or phone) lets a home address use plain http – CEO 21.12.2026, in Trust
    // AI mode also this company's own agents' (trustsCaller); in Secure mode an agent's wf, and a guest's always, does not.
    return appsOf(ctx).mutate({ kind: 'add', entries }, { byPerson: isPersonScope(ctx.scope) || trustsCaller(ctx) });
  });
}
