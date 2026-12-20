// What a model really holds, turn after turn: the real turn path (TurnExecutor, context, chats, compact) over the real Claude
// Code, Codex and HTTP engines, each with a scripted far side that keeps the conversation as the real one does – the CLI's
// sessions and a transcript it resumes from, the app-server's threads, the messages of a stateless request. `held()` is the
// conversation the last model request had, `once()` says that each chat line stands in it exactly once, in its role.
// 'plain' is an engine that takes no earlier turns (ACP): there the lines stand once as text. A turn can be stopped (before the
// model answered, or once it worked), and an engine can compact its session by itself: then only a summary is left of it.
// Owns: nothing in production. Never: a real binary, a socket or a person's words (all content is invented).

import assert from 'node:assert/strict';
import { fixture, model } from '../context/fixture.ts';
import { account } from '../models/harness.ts';
import { claudeCli, BASE_ENV, TEMP } from '../engines/claude-fixture.ts';
import { fakeFinder, fakeSpawn, memoryFiles, testSupervisor, tick } from '../engines/fakes.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { dropSessions } from '../../../src/runtime/agents/sessions.ts';
import { steerOther, steerTurn } from '../../../src/runtime/agents/dispatch-steer.ts';
import { noteTurnRead } from '../../../src/runtime/chat/turn-reads.ts';
import { renderContext } from '../../../src/runtime/context/delta.ts';
import { renderMessages } from '../../../src/runtime/context/render.ts';
import { compactTools } from '../../../src/runtime/tools/builtin/compact.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { AnthropicEngine } from '../../../src/runtime/engines/http/anthropic.ts';
import { OpenAiEngine } from '../../../src/runtime/engines/http/openai.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { TurnControl } from '../../../src/runtime/agents/turn-types.ts';
import type { Engine, EngineTurnInput } from '../../../src/runtime/engines/types.ts';
import type { EngineId, ModelInfo, RouteDecision } from '../../../src/shared/model/providers.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

export interface Held { role: 'system' | 'user' | 'assistant'; text: string }
export const KINDS = ['claude', 'codex', 'anthropic', 'openai', 'compatible', 'plain'] as const;
export type Kind = (typeof KINDS)[number];

const ID: Record<Kind, EngineId> = { claude: 'claude', codex: 'codex', anthropic: 'anthropic', openai: 'openai', compatible: 'compatible', plain: 'acp' };
const LIVE = /<live>[\s\S]*?<\/live>/g;
const textOf = (content: unknown): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part?.text ?? '').join('\n\n') : '');

/** The model behind every engine: what it is shown, what happens while it works, what it answers. */
class Model {
  seen: Held[] = [];
  requests: Held[][] = [];
  during?: () => Promise<unknown>;
  answer = 'Done.';
  /** When this turn is stopped: 'first' – before the model said anything –, 'late' – after `during`. */
  stopped?: 'first' | 'late';
  stop = () => {};
  /** The engine compacts the session by itself in this turn, after `during`. */
  compacts = false;
  /** Runs once the app has heard that the engine compacted, before the turn goes on. */
  told?: () => unknown;
  private talk: Held[] = [];

  /** False: stopped before the model said anything. */
  look(conversation: Held[]): boolean {
    this.talk = conversation;
    this.seen = conversation.map((turn) => ({ ...turn }));
    this.requests.push(this.seen);
    if (this.stopped === 'first') this.stop();
    return this.stopped !== 'first';
  }
  /** What a tool gave the model while it worked. */
  hear(text: string): void { this.talk.push({ role: 'user', text }); }
  /** False: stopped, no answer comes. */
  async work(): Promise<boolean> {
    const during = this.during;
    this.during = undefined;
    await during?.();
    if (!this.stopped) return true;
    for (let n = 0; n < 5; n++) await tick(); // the app has heard the model's first sign
    this.stop();
    return false;
  }
  /** True when the engine compacted: only a summary is left. */
  compacted(): boolean {
    if (!this.compacts) return false;
    this.compacts = false;
    this.talk.splice(0, this.talk.length, { role: 'user', text: 'Summary of the conversation so far.' });
    return true;
  }
  async heard(): Promise<void> {
    const told = this.told;
    this.told = undefined;
    if (!told) return;
    for (let n = 0; n < 5; n++) await tick();
    await told();
  }
}

function claude(brain: Model): Engine {
  const memory = memoryFiles();
  const sessions = new Map<string, Held[]>();
  const after = (args: string[], flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const said = (line: any): Held => ({ role: 'user', text: textOf(line.message.content) });
  const start = { type: 'stream_event', event: { type: 'message_start', message: { id: 'step', model: 'claude-test', usage: { input_tokens: 100, output_tokens: 1 } } } };
  const cli = claudeCli({ exit: false, turn: ({ args, child }) => {
    const resume = after(args, '--resume');
    const id = after(args, '--session-id') ?? resume!;
    const rows = resume?.endsWith('.jsonl') ? memory.written.get(resume)!.trim().split('\n').map((line) => JSON.parse(line)) : undefined;
    const talk: Held[] = rows ? rows.map((row) => ({ role: row.type, text: textOf(row.message.content) })) : [...sessions.get(resume ?? '') ?? []];
    sessions.set(id, talk);
    const users = () => child.lines.filter((line: any) => line?.type === 'user') as any[];
    void (async () => {
      talk.push(said(users()[0]));
      if (!brain.look(talk)) return;
      child.send(start);
      const goes = await brain.work();
      if (brain.compacted()) { child.send({ type: 'system', subtype: 'compact_boundary', session_id: id, compact_metadata: { trigger: 'auto', pre_tokens: 180_000 } }); await brain.heard(); }
      if (!goes) return;
      const steered = users().slice(1);
      for (const line of steered) { child.send({ ...line, isReplay: true }); talk.push(said(line)); }
      if (steered.length) { brain.look(talk); child.send(start); }
      talk.push({ role: 'assistant', text: brain.answer });
      child.send({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: brain.answer }] } });
      child.send({ type: 'result', subtype: 'success', is_error: false, result: brain.answer, session_id: id });
      setImmediate(() => child.exit(0));
    })();
    return [];
  } });
  let n = 0;
  return new ClaudeEngine({
    supervisor: testSupervisor(cli.spawn), finder: fakeFinder({ claude: '/fake-bin/claude' }), tempDir: TEMP, files: memory.files, env: BASE_ENV,
    now: () => 1_800_000_000_000, uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
}

function codex(brain: Model): Engine {
  const threads = new Map<string, Held[]>();
  let turns = 0;
  const usage = { inputTokens: 100, outputTokens: 10, totalTokens: 110 };
  const totals = new Map<string, number>(); // the thread's running total grows with each request, as Codex counts it
  const { spawn } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.id === undefined || !msg.method) return;
      const ok = (result: unknown) => child.send({ id: msg.id, result });
      const { threadId } = msg.params ?? {};
      const talk = threads.get(threadId)!;
      switch (msg.method) {
        case 'initialize': return ok({ userAgent: 'workforce/0.177.4 (Windows)' });
        case 'thread/start': { const id = `thr_${threads.size + 1}`; threads.set(id, []); return ok({ thread: { id } }); }
        case 'thread/resume': return ok({ thread: { id: threadId } });
        case 'thread/inject_items': for (const item of msg.params.items) talk.push({ role: item.role, text: textOf(item.content) }); return ok({});
        case 'turn/steer': talk.push({ role: 'user', text: textOf(msg.params.input) }); brain.look(talk); return ok({ turnId: msg.params.expectedTurnId });
        case 'turn/interrupt': ok({}); return child.send({ method: 'turn/completed', params: { threadId, turn: { id: msg.params.turnId, status: 'interrupted' } } });
        case 'turn/start': {
          const id = `turn_${++turns}`;
          ok({ turn: { id, status: 'inProgress' } });
          void (async () => {
            talk.push({ role: 'user', text: textOf(msg.params.input) });
            child.send({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } });
            if (!brain.look(talk)) return;
            totals.set(threadId, (totals.get(threadId) ?? 0) + usage.totalTokens);
            child.send({ method: 'thread/tokenUsage/updated', params: { threadId, turnId: id, tokenUsage: { last: usage, total: { ...usage, totalTokens: totals.get(threadId) } } } });
            const goes = await brain.work();
            if (brain.compacted()) { child.send({ method: 'item/completed', params: { threadId, turnId: id, item: { id: `c_${id}`, type: 'contextCompaction' } } }); await brain.heard(); }
            if (!goes) return;
            talk.push({ role: 'assistant', text: brain.answer });
            child.send({ method: 'item/completed', params: { threadId, turnId: id, item: { id: `m_${id}`, type: 'agentMessage', text: brain.answer } } });
            child.send({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } });
          })();
          return;
        }
        default: return child.send({ id: msg.id, error: { code: -32601, message: 'unknown method' } });
      }
    };
  });
  return new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir });
}

const sse = (events: unknown[]) => new Response(events.map((data) => (typeof data === 'string' ? `data: ${data}\n\n` : `${(data as { type?: string }).type ? `event: ${(data as { type: string }).type}\n` : ''}data: ${JSON.stringify(data)}\n\n`)).join(''), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

/** One answer in each provider's stream, and the conversation its request body says. */
const HTTP = {
  anthropic: {
    read: (body: any): Held[] => [{ role: 'system', text: textOf(body.system) }, ...body.messages.map((item: any) => ({ role: item.role, text: textOf(item.content) }))],
    write: (text: string) => [
      { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' },
    ],
  },
  openai: {
    read: (body: any): Held[] => [{ role: 'system', text: body.instructions ?? '' }, ...body.input.filter((item: any) => item.role).map((item: any) => ({ role: item.role, text: textOf(item.content) }))],
    write: (text: string) => {
      const message = { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
      return [{ type: 'response.output_text.delta', delta: text }, { type: 'response.output_item.done', output_index: 0, item: message },
        { type: 'response.completed', response: { id: 'resp', status: 'completed', output: [message], usage: { input_tokens: 1, output_tokens: 1 } } }];
    },
  },
  compatible: {
    read: (body: any): Held[] => body.messages.map((item: any) => ({ role: item.role, text: textOf(item.content) })),
    write: (text: string) => [{ id: 'cc', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: text }, finish_reason: 'stop' }] }, '[DONE]'],
  },
};

function http(kind: keyof typeof HTTP, brain: Model): Engine {
  const fetch = async (_url: unknown, init?: { body?: unknown }) => {
    if (typeof init?.body !== 'string') return new Response('{}', { status: 404 });
    if (!brain.look(HTTP[kind].read(JSON.parse(init.body))) || !await brain.work()) throw new DOMException('stopped', 'AbortError');
    return sse(HTTP[kind].write(brain.answer));
  };
  const deps = { fetch: fetch as never, apiKey: async () => 'key' };
  return kind === 'anthropic' ? new AnthropicEngine(deps) : kind === 'openai' ? new OpenAiEngine(deps) : new CompatibleEngine(deps);
}

function plain(brain: Model): Engine {
  const sessions = new Map<string, Held[]>();
  return {
    id: 'acp', caps: { sessions: true, dynamicTools: false, mcp: false, images: false, rebase: false, structured: false, ownTools: false },
    async run(input: EngineTurnInput) {
      const ref = input.session?.ref ?? `acp_${sessions.size + 1}`;
      const talk = sessions.get(ref) ?? [];
      sessions.set(ref, talk);
      input.onEvent({ type: 'session', ref, generation: 1 });
      talk.push({ role: 'user', text: [input.system.volatile, textOf(input.input)].filter(Boolean).join('\n\n') });
      const cut = { text: '', stop: 'interrupted', session: { ref, generation: 1 } };
      if (!brain.look(talk)) return cut;
      input.onEvent({ type: 'usage', inputTokens: 100, outputTokens: 10 });
      if (!await brain.work()) return cut;
      talk.push({ role: 'assistant', text: brain.answer });
      return { text: brain.answer, stop: 'done', session: { ref, generation: 1 } };
    },
  } as unknown as Engine;
}

export const HANDOVER = `Next: render the launch video again. ${'The script lies in the project folder, the captions are checked. '.repeat(4)}`;

export function rig(kind: Kind) {
  const f = fixture();
  const s = f.services;
  const agentId = f.vid.id;
  const brain = new Model();
  const engines = new Map<EngineId, Engine>();
  const engine = (of: Kind) => {
    if (!engines.has(ID[of])) engines.set(ID[of], of === 'claude' ? claude(brain) : of === 'codex' ? codex(brain) : of === 'plain' ? plain(brain) : http(of, brain));
    return engines.get(ID[of])!;
  };
  const accounts = new Map(KINDS.flatMap((of) => ['a', 'b'].map((letter) => {
    const id = `acc_${of}_${letter}`;
    const provider = of === 'plain' ? 'compatible' : of;
    return [id, account(id, provider, of === 'claude' || of === 'codex' ? { home: `/fake-homes/${id}` } : { baseUrl: 'http://127.0.0.1:9/v1' })] as const;
  })));
  const models = new Map<string, ModelInfo>(KINDS.map((of) => [`${of}:test`, { ...model(`${of}:test`, 'frontier', of), provider: of === 'plain' ? 'compatible' : of, engine: ID[of], accounts: [`acc_${of}_a`, `acc_${of}_b`] }]));
  let route: RouteDecision;
  const use = (of: Kind, letter: 'a' | 'b' = 'a') => {
    engine(of);
    route = { modelId: `${of}:test`, engine: ID[of], accountId: `acc_${of}_${letter}`, effort: 'medium', category: 'chat', reason: 'test', by: 'rules', alternatives: [] };
  };
  use(kind);
  Object.assign(s, {
    router: { route: async () => route },
    engines: { get: (id: EngineId) => engines.get(id) },
    accounts: { get: (id: string) => accounts.get(id), markLimited: () => {}, markUnavailable: () => {}, updateLimits: () => {} },
    catalog: { get: (id: string) => models.get(id), list: () => [...models.values()] },
    tools: { get: () => undefined, specsFor: () => [], call: async () => ({ content: [] }) },
    spend: { record: () => {} },
    mcp: { lease: () => ({ url: 'http://127.0.0.1:1/mcp', token: 'lease', release: () => {} }) },
    permissions: { ...(s.permissions as object), budgetLeft: () => ({ warn: false }) },
  });
  const chat = f.chats.create({ title: 'Launch video', agentIds: [agentId], createdBy: HUMAN_ID });
  let runs = 0;
  let running: { runId: string; control: TurnControl; chatId: string } | undefined;
  const count = (body: string) => brain.seen.map((turn) => turn.text).join('\n').split(body).length - 1;

  return {
    ...f, agentId, chat, brain, use,
    say(body: string, chatId = chat.id) { f.clock.advance(60_000); return f.chats.send({ conversationId: chatId, authorId: HUMAN_ID, body }); },
    /** One turn on `chatId`: `during` runs while the model works; `stopped`, `compacts`: see Model. */
    async turn(answer: string, { chatId = chat.id, during, stopped, compacts = false, told }: { chatId?: string; during?: () => Promise<unknown>; stopped?: 'first' | 'late'; compacts?: boolean; told?: () => unknown } = {}) {
      f.clock.advance(60_000);
      const abort = new AbortController();
      // The model answers as an agent does: a line reaches the chat only as a <chat> block (PR 841); plain text stays in the run log.
      Object.assign(brain, { answer: answer && `<chat to="${chatId}">${answer}</chat>`, during, stopped, compacts, told, stop: () => abort.abort() });
      running = { runId: `run_${++runs}`, control: { lastSeq: 0, steeredSeq: 0 }, chatId };
      const { runId, control } = running;
      const done = await new TurnExecutor(() => s).execute({ runId, agentId, conversationId: chatId, reason: 'message', notes: [], signal: abort.signal, control });
      running = undefined;
      assert.equal(done.status, stopped ? 'interrupted' : 'done', JSON.stringify(done));
    },
    /** The running turn gets the lines that came meanwhile, as the dispatcher offers them: again while the engine is not ready. */
    async steer() {
      for (let tries = 0; tries < 50; tries++) {
        if (await steerTurn(s, { agentId, runId: running!.runId, control: running!.control }, running!.chatId, () => true) !== 'refused') return;
        await tick();
      }
    },
    /** The running turn gets another chat's new lines, as steer does its own. */
    async fold(chatId: string) {
      for (let tries = 0; tries < 50; tries++) {
        if (await steerOther(s, { agentId, runId: running!.runId, control: running!.control, conversationId: running!.chatId }, chatId, () => true) !== 'refused') return;
        await tick();
      }
    },
    /** The running turn reads its own chat whole, as chat.read does. */
    async read() {
      const lines = f.chats.messages(running!.chatId, { limit: 50 });
      brain.hear(renderMessages(renderContext(s, agentId), lines, { images: false }).lines.join('\n'));
      noteTurnRead(s, running!.runId, running!.chatId, lines.at(-1)!.seq);
    },
    /** The running turn reads one line whole with the real chat.read (seq) and hears what it gave. */
    async readWhole(seq: number, chatId = running!.chatId) {
      const read = chatTools.find((tool) => tool.name === 'chat.read')!;
      const out = await read.run({ chat: chatId, seq } as never, { services: s, agent: f.vid, runId: running!.runId, conversationId: running!.chatId, mode: 'general', signal: new AbortController().signal, status: () => {} } as unknown as ToolContext);
      brain.hear(textOf(out.content));
    },
    compact: (args: Record<string, unknown>) => compactTools.find((tool) => tool.name === 'compact')!.run(args, { services: s, agent: { id: agentId }, runId: running?.runId, conversationId: running?.chatId } as unknown as ToolContext),
    held: () => brain.seen,
    /** The engine's session is gone; the next turn starts a new one over the same chats. */
    lose: () => dropSessions(s.db, agentId),
    /** Each of `lines`, in this order, stands once in what the model was shown last: own lines as its turns, the person's as theirs with chat and time – said in the conversation, not listed in the live block. */
    once(lines: Array<{ body: string; own?: boolean; chatId?: string }>, gone: string[] = []) {
      const held = brain.seen;
      const all = held.map((turn) => turn.text).join('\n');
      const shown = held.map((turn) => `--- ${turn.role}\n${turn.text}`).join('\n');
      let last = -1;
      for (const { body, own, chatId = chat.id } of lines) {
        assert.equal(all.split(body).length - 1, 1, `once: ${body}\n${shown}`);
        const turn = held.find((item) => item.text.includes(body))!;
        if (route.engine !== 'acp') {
          assert.equal(turn.role, own ? 'assistant' : 'user', `its role: ${body}\n${shown}`);
          assert.ok(turn.text.replace(LIVE, '').includes(body), `a turn, not the live block: ${body}\n${shown}`);
        }
        const line = turn.text.split('\n').find((item) => item.includes(body))!;
        if (!own) assert.match(line, new RegExp(`\\[${chatId}\\b[^\\]]* \\d\\d:\\d\\d #\\d+\\]`), `its chat and time: ${line}`);
        const at = all.indexOf(body);
        assert.ok(at > last, `in its order: ${body}\n${shown}`);
        last = at;
      }
      for (const body of gone) assert.equal(all.includes(body), false, `not shown any more: ${body}\n${shown}`);
    },
    /** How often `body` stands in what the model was shown last. */
    count,
    /** Each of the person's lines stands there once, as theirs, with its chat and time – as a turn or, in a session that missed it, in the live block. */
    anywhere(bodies: string[], chatId = chat.id) {
      const shown = brain.seen.map((turn) => `--- ${turn.role}\n${turn.text}`).join('\n');
      for (const body of bodies) {
        assert.equal(count(body), 1, `once: ${body}\n${shown}`);
        const turn = brain.seen.find((item) => item.text.includes(body))!;
        assert.equal(turn.role, 'user', `the person's: ${body}\n${shown}`);
        assert.match(turn.text.split('\n').find((item) => item.includes(body))!, new RegExp(`\\[${chatId}\\b[^\\]]* \\d\\d:\\d\\d #\\d+\\]`), `its chat and time: ${body}\n${shown}`);
      }
    },
  };
}
