// The hearing-again harness of the voice tests (2.1.114: shared by retake.test.ts and retake-takes.test.ts): a chat with one agent,
// accounts and models that hear, and a listener that answers what the test says once the test opens the gate (settle).
// Owns: that set-up. Never: a test of its own, a network call or a real recording.

import { fileURLToPath } from 'node:url';
import { DeliveryServiceImpl } from '../../../src/runtime/chat/delivery.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ListenInput } from '../../../src/runtime/decision/listener.ts';
import { VoiceRetake } from '../../../src/runtime/voice/retake.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { agent, harness } from '../chat/harness.ts';

export const HERE = fileURLToPath(import.meta.url); // a file that exists: "the recording's bytes are on this PC"
export const FILE = 'f'.repeat(64);
export const VOICE = [{ fileId: FILE, name: 'voice.wav', mime: 'audio/wav', size: 64_000 }];
export const FAST = 'Bitte buche den Zug für Montag';

export const acc = (id: string, provider: string, patch: Partial<Account> = {}): Account =>
  ({ id, provider, label: id, auth: provider === 'ollama' ? 'local' : provider === 'openrouter' ? 'api_key' : 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0, ...patch }) as Account;
export const PLUS = acc('acc_plus', 'codex', { plan: 'plus' });
export const MAX = acc('acc_max', 'claude', { plan: 'max' });
export const KEY = acc('acc_key', 'openrouter');
export const LOCAL = acc('acc_local', 'ollama');

/** Accounts, models that hear (one per provider) and settings – the parts listenOptions and the agent's model read. */
export function models(accounts: Account[], voice: Record<string, unknown> = {}) {
  const list = [...new Set(accounts.map((one) => one.provider))].map((provider) => ({
    id: `${provider}:hears`, provider, model: 'qwen2.5-omni-7b', engine: 'compatible', caps: {}, available: true, accounts: [],
  }));
  const deaf = { id: 'codex:deaf', provider: 'codex', model: 'gpt-4o', engine: 'compatible', caps: {}, available: true, accounts: [] };
  const settings = { routing: { allowPaidFallback: true }, voice: { vocabulary: ['Teydra'], ...voice } };
  return {
    accounts: { candidates: () => accounts, get: (id: string) => accounts.find((one) => one.id === id) },
    catalog: { list: () => [...list, deaf], get: (id: string) => [...list, deaf].find((one) => one.id === id) },
    settings: { get: () => settings },
  } as unknown as Pick<RuntimeServices, 'accounts' | 'catalog' | 'settings'>;
}

/** A tenth of a second of 16 kHz PCM16 whose samples are `fill`. */
export const wav = (fill: number): string => {
  const data = Buffer.alloc(3_200, fill);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16_000, 24); head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]).toString('base64');
};

export const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

type Answer = string | Error | ((input: ListenInput) => string | Error);

/** A hearing model's answer in the form it is asked for (shared/voice/heard.ts). */
export const said = (text: string, ...notes: string[]) => `<words>${text}</words><notes>${notes.join('\n')}</notes>`;
export const NOTE = '"Zug" 70 %, maybe "Flug"; undeutlich';
const TWO_VOICES = `<words by="Stan">Bitte buche den Zug für Montag.</words><words by="Anna">Und ein Hotel.</words><notes>${NOTE}</notes>`;

export function setup(options: { accounts?: Account[]; voice?: Record<string, unknown>; pin?: string; answer?: Answer; waitMs?: number } = {}) {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom', options.pin ? { modelPolicy: { pin: options.pin } as never } : {}));
  const services = h.services as RuntimeServices & Record<string, unknown>;
  Object.assign(services, models(options.accounts ?? [LOCAL], options.voice));
  const infos: Array<{ message: string; data?: Record<string, unknown> }> = [];
  services.log = { ...services.log, info: (message: string, data?: Record<string, unknown>) => { infos.push({ message, data }); } } as RuntimeServices['log'];
  /** 2.1.84: the one info line of a voice message whose text is not the hearing model's – its reason. */
  const untaken = () => infos.filter((one) => one.message === 'voice message text not from the hearing model').map((one) => one.data);
  services.stt = { state: () => 'ready' } as unknown as RuntimeServices['stt'];
  services.files = {
    path: () => HERE, local: async () => HERE,
    get: (id: string) => ({ id, name: 'voice.wav', mime: 'audio/wav', size: VOICE[0].size, createdAt: 1 }),
  } as unknown as RuntimeServices['files'];
  const heard: ListenInput[] = [];
  /** What the listener answers; a function answers per hearing. */
  let answer: Answer = options.answer ?? TWO_VOICES;
  let gate: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => { gate = resolve; });
  const retake = new VoiceRetake(() => services, async (input) => {
    heard.push(input);
    await opened;
    const said = typeof answer === 'function' ? answer(input) : answer;
    if (said instanceof Error) throw said;
    return { text: said, modelId: 'ollama:hears', paid: false };
  });
  services.delivery = new DeliveryServiceImpl(services, { dictationWaitMs: options.waitMs ?? 60_000 });
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const voice = (body = FAST, recording = FILE) => h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body, attachments: [{ ...VOICE[0], fileId: recording }], speech: { source: 'endpoint', recording } } as never);
  const settle = async () => { gate(); for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 5)); };
  const woken = () => h.wakeRows().map((row) => row.agent_id);
  const row = (id: string) => new MessageRepo(h.db).get(id)!;
  return { ...h, chat, voice, settle, woken, row, heard, retake, untaken, setAnswer: (next: Answer) => { answer = next; } };
}
