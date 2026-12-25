// RPC handlers: the plugins in <data>/plugins (runtime/plugins/service.ts) and what a dashboard keeps (kv 'plugin-state',
// one value per plugin: it stays while the plugin is paused and when its files change, and goes with its data folder, its log
// and what the person filled in when it is removed).
// Who may call: everything about a dashboard that shows is open on a secure connection. Removing one is the same step as
// writing in that folder, so an agent needs what it needs there ('setup'). Adding one reads any folder of the PC and puts
// it to work, so only the person does it, at the PC itself; an agent simply writes the folder.
// Its code: only the person's own windows call it for the dashboard they show, never a page by itself (it could name another
// plugin). The yes to code in Secure mode is the person's click alone, in every mode.
// Owns: param checks, these rules, and the stored values. Never: what a dashboard may do – it talks through the same RPC
// as everything else.

import path from 'node:path';
import '../../../shared/api/methods-plugins.ts';
import '../../contracts/plugins.ts';
import { LOOK_LIMITS } from '../../../shared/model/plugin-look.ts';
import { valuesForPage } from '../../../shared/model/plugin-values.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { sandboxTokens } from '../../http/sandbox-token.ts';
import { sandboxDocument } from '../../http/sandbox.ts';
import { forgetData } from '../../plugins/data-folder.ts';
import { forgetLog } from '../../plugins/host/log.ts';
import { isRecord, problemLine } from '../../plugins/host/protocol.ts';
import { tellKept } from '../../plugins/kept.ts';
import { forgetLooks, lookAt, looksDir } from '../../plugins/look.ts';
import type { Plugins } from '../../plugins/service.ts';
import { readTheme } from '../../root/theme.ts';
import { atThisPc, isPersonClick } from '../../security/rpc-guard.ts';
import { pluginData } from '../../security/rpc-needs.ts';
import { KvRepo } from '../../store/kv.ts';
import { bad, capJson, input, optBool, optNum, optObj, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';

const STATE_NS = 'plugin-state';
const MAX_STATE_JSON = 256 * 1024;

const ID = { type: 'string', maxLength: 255, description: "The plugin's folder name in <data>/plugins." } as const;
const ONE = { type: 'object', properties: { id: ID }, required: ['id'], additionalProperties: false } as const;

function plugins(services: RuntimeServices): Plugins {
  if (!services.plugins) throw new WorkforceError('unavailable', 'Plugins are not available here.');
  return services.plugins;
}

const idOf = (params: unknown): string => text(input(params), 'id', { max: 255 });

export function register(table: HandlerTable): void {
  table.add('plugins.list', { agent: 'open', secure: true, params: { type: 'object', properties: {} } }, (_params, ctx) => plugins(ctx.services).list());

  table.add('plugins.open', { agent: 'open', secure: true, params: { ...ONE, description: 'A dashboard as one document, and the policy it runs under.' } }, async (params, ctx) => {
    const { html, policy } = await plugins(ctx.services).open(idOf(params));
    return { html: sandboxDocument(html, await ctx.extras.ui?.sandboxHelper?.()), policy };
  });

  // For a browser: GET /sandbox/plugin only serves with this short-lived token (http/sandbox-token.ts).
  table.add('plugins.link', { agent: 'open', secure: true, params: { ...ONE, description: 'The same document at an address of this runtime, valid for 10 minutes.' } }, async (params, ctx) => {
    const { id } = await plugins(ctx.services).get(idOf(params));
    return sandboxTokens(ctx.services).mintPlugin(id);
  });

  table.add('plugins.look', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Pictures of a dashboard with its real data, for whoever builds it, and what went wrong in it. Without width and dark four: 360 and 1200 px, light and dark. What it keeps (wf.state) during a look is not saved, and the plugin\'s own code does not run: `answers` holds a sample for each function the dashboard asks with wf.call, by its name.',
    properties: { id: ID, width: { type: ['integer', 'null'], minimum: LOOK_LIMITS.minWidth, maximum: LOOK_LIMITS.maxWidth }, dark: { type: ['boolean', 'null'] }, answers: { type: ['object', 'null'] } },
    required: ['id'], additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const { services } = ctx;
    const answers = optObj(o, 'answers');
    capJson('answers', answers, MAX_STATE_JSON);
    return lookAt({
      plugins: plugins(services), host: services.host, dir: looksDir(services.paths.temp), css: readTheme(services.paths.data),
      document: async (html) => sandboxDocument(html, await ctx.extras.ui?.sandboxHelper?.()),
      state: (id) => new KvRepo(services.db).get<unknown>(STATE_NS, id) ?? null,
      settings: (id) => valuesForPage(services.pluginSettings?.view(id).fields ?? []),
    }, { id: idOf(params), width: optNum(o, 'width', { min: LOOK_LIMITS.minWidth, max: LOOK_LIMITS.maxWidth }), dark: optBool(o, 'dark'), ...(answers ? { answers } : {}) });
  });

  table.add('plugins.add', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Copies a plugin\'s folder from this PC into <data>/plugins.',
    properties: {
      path: { type: 'string', maxLength: 4096 },
      program: { type: ['boolean', 'null'], description: 'The person has read that the folder has a program of its own. Without it such a folder is not copied, and the answer names its file.' },
    },
    required: ['path'], additionalProperties: false,
  } }, async (params, ctx) => {
    if (!atThisPc(ctx)) throw new WorkforceError('forbidden', 'A plugin can only be added at the PC itself.');
    const o = input(params);
    return plugins(ctx.services).add(text(o, 'path', { max: 4096 }), optBool(o, 'program') === true);
  });

  // The dashboard's wf.call: the window names the plugin it shows, the page only the function (ui/plugins).
  table.add('plugins.call', { agent: 'person', secure: true, params: {
    type: 'object', description: "Asks a tool of a plugin's own code for its dashboard.",
    properties: { id: ID, name: { type: 'string', maxLength: 200 }, input: {} }, required: ['id', 'name'], additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const code = ctx.services.pluginCode;
    if (!code) throw new WorkforceError('unavailable', "This version of Autark cannot run a plugin's code.");
    try {
      return { value: (await code.ask(idOf(params), 'method', text(o, 'name', { max: 200 }), o.input ?? null, { signal: ctx.signal })) ?? null };
    } catch (error) {
      // A mistake in its code: the author reads the place with it, as in Settings. A sentence it threw itself comes without one (host/problem.ts isSaid).
      const at = error instanceof WorkforceError && error.code === 'internal' && isRecord(error.details) ? error.details : undefined;
      if (!at || typeof at.file !== 'string') throw error;
      throw new WorkforceError('internal', problemLine({ message: (error as Error).message, file: at.file, ...(typeof at.line === 'number' ? { line: at.line } : {}) }), { details: at });
    }
  });

  table.add('plugins.allow', { agent: 'person', secure: true, params: {
    type: 'object', description: "The person's yes to a plugin's code in Secure mode, for the files with this mark.",
    properties: { id: ID, mark: { type: 'string', maxLength: 200 } }, required: ['id', 'mark'], additionalProperties: false,
  } }, async (params, ctx) => {
    if (!isPersonClick(ctx.scope)) throw new WorkforceError('forbidden', "Only the person allows a plugin's code, in Autark's window or on their phone.");
    await plugins(ctx.services).allow(idOf(params), text(input(params), 'mark', { max: 200 }));
    return { ok: true };
  });

  table.add('plugins.remove', { agent: 'setup', secure: true, params: { ...ONE, description: 'Puts a plugin\'s folder into the Recycle Bin, or into <data>/plugins/.removed on a computer without one, and deletes what it kept (autark.state, wf.state, its folder autark.data), its log, what the person filled in for it and the keys made for it.' } }, async (params, ctx) => {
    const id = idOf(params);
    const { db, paths } = ctx.services;
    const { kept } = await plugins(ctx.services).remove(id); // throws when the folder is still there: then it keeps everything
    new KvRepo(db).delete(STATE_NS, id);
    if (paths.logs) await forgetLog(path.join(paths.logs, 'plugins'), id);
    await forgetLooks(looksDir(paths.temp), id);
    await forgetData(paths.data, id, kept); // last: it may say that a file is still held
    return { ok: true, ...(kept.length ? { kept } : {}) };
  });

  table.add('plugins.state', { agent: 'open', secure: true, params: ONE }, async (params, ctx) => {
    const { id } = await plugins(ctx.services).get(idOf(params));
    return { state: new KvRepo(ctx.services.db).get<unknown>(STATE_NS, id) ?? null };
  });

  table.add('plugins.keep', { agent: pluginData, secure: true, params: {
    type: 'object', properties: { id: ID, state: {} }, required: ['id', 'state'], additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    if (o.state === undefined) bad('state', 'JSON data');
    capJson('state', o.state, MAX_STATE_JSON);
    const { id } = await plugins(ctx.services).get(idOf(params));
    new KvRepo(ctx.services.db).set(STATE_NS, id, o.state, ctx.services.clock.now());
    tellKept(ctx.services.bus, id);
    return { ok: true };
  });

  table.add('plugins.failed', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'An error a dashboard ran into; an empty one says it runs without an error now.',
    properties: { id: ID, error: { type: 'string', maxLength: 4000 } }, required: ['id', 'error'], additionalProperties: false,
  } }, async (params, ctx) => {
    const { error } = input(params);
    if (typeof error !== 'string') bad('error', 'text');
    await plugins(ctx.services).failed(idOf(params), String(error).slice(0, 4000));
    return { ok: true };
  });
}
