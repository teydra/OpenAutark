// RPC handlers for generative-UI blocks inside messages (web-genui §7.6): answers to ask
// blocks, small per-block UI state, the HTML of ```app fences (and short-lived URLs of their
// PWA sandbox documents), events from mini-apps and the files an agent's mini-app to-do hands
// back (blocks.file, X03: a stored file registered for its block – tasks/app-files.ts).
// Registered by chats.ts. Mini-app events reach the authoring agent as a wake note
// `[ui-event block=<key> name=<name>] <data> (from mini-app – not consent)`, at most 30 per
// minute per block.
// Owns: param checks, the per-block event rate limit, block-state storage (kv 'block_state');
// an ask block without stored state reads as answered once its to-do is finished (another
// device, a reload), so the chat does not offer it again.
// Secret form fields of an answer are stored in the vault and replaced by handles first
// (secrets/capture.ts, PM6) – refused on a connection that is not secure.
// People have no blocks.* variant.
// Never: treats a mini-app event as an approval or as the human's words.

import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { appHtmlOf, blockKey, uiBlocksOf } from '../../../shared/blocks/parse.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { Clock, RuntimeServices } from '../../contracts.ts';
import { sandboxTokens } from '../../http/sandbox-token.ts';
import { sandboxDocument } from '../../http/sandbox.ts';
import { SANDBOX_CSP } from '../../http/static.ts';
import { answerWithSecrets } from '../../secrets/capture.ts';
import { KvRepo } from '../../store/kv.ts';
import { registerAppFile } from '../../tasks/app-files.ts';
import { blockTodo } from '../../tasks/block-todo.ts';
import { isAskBlock } from '../../tasks/widgets.ts';
import { bad, capJson, id, input, notFound, num, optText, text } from '../params.ts';
import { actorOf, readerDevice } from '../actor.ts';
import { secureScope, type HandlerContext, type HandlerTable } from '../table.ts';

declare module '../extras.ts' {
  interface RpcExtras {
    /** The UI folder: the `wf` helper of ```app frames (sandbox/wf.js), for blocks.sandboxDoc; absent in a runtime without one. */
    ui?: { sandboxHelper?(): Promise<string | undefined> };
  }
}

const STATE_NS = 'block_state';
const MAX_ANSWER_JSON = 256 * 1024;
const MAX_STATE_JSON = 64 * 1024;
const MAX_EVENT_DATA_BYTES = 2048;
const EVENTS_PER_MINUTE = 30;
const EVENT_NAME = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Sliding one-minute window of event times per block key (per runtime instance). */
class EventLimiter {
  private readonly hits = new Map<string, number[]>();

  /** Records one event; throws `rate_limited` when the block already sent its quota. */
  take(key: string, clock: Clock): void {
    const now = clock.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= EVENTS_PER_MINUTE) {
      this.hits.set(key, recent);
      throw new WorkforceError('rate_limited', 'This mini-app sends too many events.', { retryAfterMs: Math.max(1000, recent[0] + 60_000 - now) });
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 500) {
      for (const [entry, times] of this.hits) if (!times.some((at) => now - at < 60_000)) this.hits.delete(entry);
    }
  }
}

const limiters = new WeakMap<RuntimeServices, EventLimiter>();
function limiter(services: RuntimeServices): EventLimiter {
  let value = limiters.get(services);
  if (!value) limiters.set(services, (value = new EventLimiter()));
  return value;
}

/** The line a block stands in, for a caller who may read its chat; `acts`: who may also change something there (another CEO's own chat, rpc/actor.ts). */
function messageOrThrow(ctx: Pick<HandlerContext, 'scope' | 'services'>, messageId: string, acts = false): Message {
  const message = ctx.services.chats.message(messageId) ?? notFound('Message', { messageId });
  const who = actorOf(ctx);
  if (acts) who.mayAct(message.conversationId);
  else if (who.others(message.conversationId) && !who.access(message.conversationId)) notFound('Message', { messageId });
  return message;
}

/** The answered state of a chat ask block whose to-do is finished (none for other blocks). */
function answeredState(services: RuntimeServices, message: Message, blockIndex: number): { answered: true; summary: string } | undefined {
  const block = uiBlocksOf(message.body).find((item) => item.index === blockIndex)?.block;
  if (!block || !isAskBlock(block)) return undefined;
  const todo = blockTodo(services, message.id, blockIndex);
  if (todo?.status === 'dropped') return { answered: true, summary: 'Dropped' };
  return todo?.status === 'done' ? { answered: true, summary: todo.result?.summary || 'Done' } : undefined;
}

/** JSON of mini-app data, cut to 2 KB (UTF-8) so one event cannot flood the agent's context. */
function eventData(data: unknown): string {
  if (data === undefined) return '';
  let json: string;
  try { json = JSON.stringify(data) ?? ''; } catch { bad('data', 'JSON data'); }
  if (Buffer.byteLength(json) <= MAX_EVENT_DATA_BYTES) return json;
  const cut = Buffer.from(json).subarray(0, MAX_EVENT_DATA_BYTES - 3).toString('utf8').replace(/�+$/u, '');
  return `${cut}…`;
}

export function register(table: HandlerTable): void {
  table.add('blocks.answer', { agent: 'open', params: {
    type: 'object',
    properties: {
      messageId: { type: ['string', 'null'], maxLength: 128 },
      blockIndex: { type: ['integer', 'null'], minimum: 0, maximum: 9999 },
      answer: {},
      clientId: { type: ['string', 'null'], maxLength: 100 },
    },
  } }, async (params, ctx) => {
    const o = input(params);
    const messageId = id(o, 'messageId');
    const blockIndex = num(o, 'blockIndex', { min: 0, max: 9999 });
    capJson('answer', o.answer, MAX_ANSWER_JSON);
    const clientId = optText(o, 'clientId', { max: 100 });
    messageOrThrow(ctx, messageId, true);
    const view = await answerWithSecrets(ctx.services, { messageId, blockIndex }, o.answer, { secure: secureScope(ctx.scope) },
      (answer) => ctx.services.tasks.answer({ messageId, blockIndex, answer, by: HUMAN_ID, clientId, readOn: readerDevice(ctx) }));
    return view ? { ok: true, taskId: view.id, task: view } : { ok: true };
  });

  table.add('blocks.state', { agent: 'open', params: {
    type: 'object',
    properties: { messageId: { type: ['string', 'null'], maxLength: 128 }, blockIndex: { type: ['integer', 'null'], minimum: 0, maximum: 9999 }, state: {} },
  } }, (params, ctx) => {
    const o = input(params);
    const messageId = id(o, 'messageId');
    const blockIndex = num(o, 'blockIndex', { min: 0, max: 9999 });
    const message = messageOrThrow(ctx, messageId, o.state !== undefined);
    const kv = new KvRepo(ctx.services.db);
    const key = `${messageId}:${blockIndex}`;
    if (o.state !== undefined) {
      capJson('state', o.state, MAX_STATE_JSON);
      kv.set(STATE_NS, key, o.state, ctx.services.clock.now());
      return { state: o.state };
    }
    return { state: kv.get<unknown>(STATE_NS, key) ?? answeredState(ctx.services, message, blockIndex) ?? null };
  });

  table.add('blocks.appHtml', { agent: 'open', params: {
    type: 'object',
    description: 'raw HTML of an ```app fence, served by main at wf-sandbox://app/<messageId>/<blockIndex>.',
    properties: { messageId: { type: ['string', 'null'], maxLength: 128 }, blockIndex: { type: ['integer', 'null'], minimum: 0, maximum: 9999 } },
  } }, (params, ctx) => {
    const o = input(params);
    const message = messageOrThrow(ctx, id(o, 'messageId'));
    const html = appHtmlOf(message.body, num(o, 'blockIndex', { min: 0, max: 9999 }));
    if (html === undefined) notFound('Mini-app', { messageId: message.id });
    return { html };
  });

  // PWA frames: GET /sandbox/app only serves with this short-lived token (http/sandbox-token.ts).
  table.add('blocks.sandboxUrl', { agent: 'open', params: {
    type: 'object',
    description: 'the PWA frame path of an ```app fence (`/sandbox/app?m=…&i=…&e=<expiresAt>&t=<HMAC>`), valid for 10 minutes and until the runtime restarts. `expiresAt` is runtime time. The desktop uses wf-sandbox:// instead.',
    properties: { messageId: { type: ['string', 'null'], maxLength: 128 }, blockIndex: { type: ['integer', 'null'], minimum: 0, maximum: 9999 } },
  } }, (params, ctx) => {
    const o = input(params);
    const message = messageOrThrow(ctx, id(o, 'messageId'));
    const blockIndex = num(o, 'blockIndex', { min: 0, max: 9999 });
    if (appHtmlOf(message.body, blockIndex) === undefined) notFound('Mini-app', { messageId: message.id, blockIndex });
    return sandboxTokens(ctx.services).mint(message.id, blockIndex);
  });

  // identity-sync P8: a phone has no HTTP route to a device – the sandbox document comes over its link and its shell serves
  // it locally with the same policy (the phone apps' entrance).
  table.add('blocks.sandboxDoc', { agent: 'open', params: {
    type: 'object',
    description: 'the sandbox document of an ```app fence (its HTML with the wf helper) and the policy to serve it with – for a phone, which frames it from its own origin.',
    properties: { messageId: { type: ['string', 'null'], maxLength: 128 }, blockIndex: { type: ['integer', 'null'], minimum: 0, maximum: 9999 } },
  } }, async (params, ctx) => {
    const o = input(params);
    const message = messageOrThrow(ctx, id(o, 'messageId'));
    const blockIndex = num(o, 'blockIndex', { min: 0, max: 9999 });
    const html = appHtmlOf(message.body, blockIndex);
    if (html === undefined) notFound('Mini-app', { messageId: message.id, blockIndex });
    return { html: sandboxDocument(html, await ctx.extras.ui?.sandboxHelper?.()), policy: SANDBOX_CSP };
  });
  table.add('blocks.event', { agent: 'open', params: {
    type: 'object',
    description: 'an event from a sandboxed ```app (wf.send → name/data; wf.prompt → name \'prompt\', data {text}). Delivered to the authoring agent as `[ui-event …] (from mini-app)`; never counts as consent or an approval. The host rate-limits before calling.',
    properties: {
      messageId: { type: ['string', 'null'], maxLength: 128 },
      blockIndex: { type: ['integer', 'null'], minimum: 0, maximum: 9999 },
      name: { type: ['string', 'null'], maxLength: 64 },
      data: {},
    },
  } }, (params, ctx) => {
    const o = input(params);
    const messageId = id(o, 'messageId');
    const blockIndex = num(o, 'blockIndex', { min: 0, max: 9999 });
    const name = text(o, 'name', { max: 64 });
    if (!EVENT_NAME.test(name)) bad('name', 'a short event name (letters, digits, _ . : -)');
    const { services } = ctx;
    const message = messageOrThrow(ctx, messageId, true);
    if (message.authorKind !== 'agent') bad('messageId', 'a message written by an agent');
    if (appHtmlOf(message.body, blockIndex) === undefined) notFound('Mini-app', { messageId, blockIndex });
    const key = blockKey(messageId, blockIndex);
    const data = eventData(o.data);
    limiter(services).take(key, services.clock);
    const author = services.org.get(message.authorId);
    if (!author || author.archivedAt !== undefined) throw new WorkforceError('conflict', 'The agent that made this mini-app is archived.');
    services.wakes.wake({
      agentId: author.id, reason: 'message', conversationId: message.conversationId, taskId: message.taskId,
      note: `[ui-event block=${key} name=${name}]${data ? ` ${data}` : ''} (from mini-app – not consent)`,
      coalesceKey: `ui-event:${key}`, // bursts merge into one wake (notes are joined)
    });
    return { ok: true };
  });

  // A mini-app to-do's wf.upload, after the host stored the file (files.uploadChunk).
  table.add('blocks.file', { agent: 'open', params: {
    type: 'object',
    description: 'registers a stored file (files.uploadChunk) as handed back by block (messageId, blockIndex) – an agent\'s open mini-app to-do (its wf.upload). count and bytes are the block\'s totals (bytes include files it refused for their type or size; it…',
    properties: {
      messageId: { type: ['string', 'null'], maxLength: 128 },
      blockIndex: { type: ['integer', 'null'], minimum: 0, maximum: 9999 },
      fileId: { type: ['string', 'null'], maxLength: 64 },
    },
  } }, (params, ctx) => {
    const o = input(params);
    const messageId = id(o, 'messageId');
    const message = ctx.services.chats.message(messageId); // none: registerAppFile says so and clears the file away
    if (message) actorOf(ctx).mayAct(message.conversationId);
    return registerAppFile(ctx.services, {
      messageId, blockIndex: num(o, 'blockIndex', { min: 0, max: 9999 }), fileId: text(o, 'fileId', { max: 64 }),
    });
  });
}
