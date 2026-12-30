// 3.1.86 (Stanislaus, 30.12.2026: "When I join a meeting with one device and try the same with my other device, as the same user, it
// always kicks the other one out."): one person in one meeting with a phone and a PC. The PC is the real Join (call-start.ts) and the
// real voice conversation of a page, on the real runtime's calls; the phone is a client of the same runtime. Both stay in; the sound
// is on one of them, and moves only when the person says so.
// Owns: these assertions only. Never: audio, a screen or the WebRTC between the devices (people-audio.test.ts).

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Signal } from '@preact/signals';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord, type LiveCall } from '../../../src/shared/model/call.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { liveCalls } from '../../../src/ui/chat/call/call-notices.ts';
import { joinCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import { inCall, stayIn } from '../../../src/ui/chat/call/quiet-here.ts';
import { quietHere } from '../../../src/ui/chat/call/quiet-state.ts';
import { stopRealtime, talking } from '../../../src/ui/chat/call/realtime-call.ts';
import { staying } from '../../../src/ui/chat/call/stay.ts';
import { PageConversation, type PageConversationDeps } from '../../../src/ui/chat/composer/pwa-conversation.ts';
import { conversations } from '../../../src/ui/lib/chat-map.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { voiceChats, voiceSessions } from '../../../src/ui/lib/shell-state.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

const flush = async () => { for (let i = 0; i < 40; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
after(() => { stopRealtime(); rpc.status.value = 'connecting'; });

test('one person in a meeting with two devices: both stay in, the second comes in quietly, and the sound moves only when the person says so', async (t) => {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_alex', 'Alex'));
  createCalls(f.services as RuntimeServices);
  t.after(() => stopCalls(f.services));
  const pc = new TestClient(f.server, OWNER), phone = new TestClient(f.server, PHONE);
  const room = f.chats.create({ agentIds: ['ag_alex'], createdBy: HUMAN_ID, settings: { room: true } });

  // the PC's page: what its runtime tells it reaches its chats, its calls and its voice, as in the app
  rpc.status.value = 'open';
  conversations.value = [room as unknown as ConversationSummary];
  const heard = new Map<string, (message: Message) => void>();
  pc.raw.onFrame((frame) => {
    const { event, data } = frame as { event?: string; data?: unknown };
    if (event === 'calls.live') (liveCalls as Signal<LiveCall[]>).value = (data as { calls: LiveCall[] }).calls;
    else if (event) heard.get(event)?.((data as { message?: Message }).message ?? data as Message);
  });
  await pc.call('events.subscribe', { topics: ['chats', `chat:${room.id}`] });
  const call = staying(((method: string, params?: unknown) => pc.call(method, params)) as unknown as typeof rpc.call);
  let mics = 0;
  const page = new PageConversation({
    rpc: { call, on: (event: string, fn: (message: Message) => void) => { heard.set(event, fn); return () => undefined; }, onOpen: () => () => undefined },
    holdTopic: () => () => undefined,
    capture: { openMicrophone: async () => { mics++; return { stream: {} as MediaStream, close: () => undefined }; }, upload: async () => ({ id: 'f'.repeat(64) }), now: () => 1 },
    speech: { speak: () => undefined, cancel: () => undefined },
    wakeLock: async () => ({ release: () => undefined }),
    onHide: () => () => undefined,
    microphoneProblem: () => undefined,
    takenOver: stayIn,
    publish: (mic: Parameters<typeof voiceChats>[0], _error: unknown, chats: Parameters<typeof voiceChats>[1]) => { voiceSessions.value = voiceChats(mic, chats); },
    after: () => () => undefined,
    newId: () => 'id_1',
  } as unknown as PageConversationDeps);
  const deps: TalkDeps = {
    call, prepare: () => null, discard: () => undefined, engine: async () => null,
    live: async () => undefined, realtime: async () => undefined, realtimeOn: () => false,
    voice: (id, callId) => page.start(id, callId).then(() => true, () => false),
    microphone: async () => { mics++; return { close: () => undefined }; },
    miss: () => undefined, error: () => undefined, move: async () => true, pause: async () => undefined,
  };
  const { callId } = await phone.call<{ callId: string }>('calls.start', { conversationId: room.id });
  const row = () => callRecord(f.chats.messages(room.id, { limit: 50 }).find((message) => callRecord(message)?.id === callId)!)!;
  /** Whose sound it is, which devices are in beside it, and how the PC's own screen stands: in the meeting, talking there. */
  const now = () => ({
    sound: row().participant, beside: row().joined?.map((leg) => leg.participant) ?? [],
    pcIn: inCall(room.id), pcTalks: talking(room.id),
  });
  await flush();

  await joinCall(room.id, callId, deps);
  await flush();
  assert.deepEqual({ ...now(), mics }, { sound: 'device:dev_phone', beside: ['device:pc'], pcIn: true, pcTalks: false, mics: 0 }, 'the PC is in beside the phone, which keeps the sound');
  assert.equal(quietHere(room.id), true);

  await joinCall(room.id, callId, deps); // the person switches the sound to the PC
  await flush();
  assert.deepEqual(now(), { sound: 'device:pc', beside: ['device:dev_phone'], pcIn: true, pcTalks: true }, 'the PC talks now, and the phone is still in');

  await phone.call('calls.start', { conversationId: room.id, callId }); // and back, on the phone
  await flush();
  assert.deepEqual(now(), { sound: 'device:dev_phone', beside: ['device:pc'], pcIn: true, pcTalks: false }, 'the PC lost the sound, not its place');
  await phone.call('calls.end', { callId });
  await flush();
  assert.deepEqual({ ended: row().endedAt !== undefined, pcIn: inCall(room.id) }, { ended: false, pcIn: true }, 'the phone left alone');
  page.stop(room.id);
});
