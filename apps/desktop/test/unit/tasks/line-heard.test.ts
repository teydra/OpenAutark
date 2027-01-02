// Work with a spoken line starts from its better words (2.1.114, owner 21.12.2026: the wrong names must go): the to-do stands at once
// with the plain service's words, but who gets it is asked only when the hearing model wrote its line anew (tasks/line-heard.ts),
// and the asks the line lists are read from those words. When they never come, it goes out after a minute with the first ones;
// a typed line, and one nobody hears again, waits for nothing.
// Owns: these assertions only. Never: a real hearing model or a real router.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { FILE_RETAKE_WAIT_MS, VoiceRetake } from '../../../src/runtime/voice/retake.ts';
import type { DecisionRequest } from '../../../src/runtime/contracts.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { AddLineResult } from '../../../src/shared/model/task-center.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { LOCAL, models, said, wav } from '../voice/retake-harness.ts';

const FAST = 'Schick das Paket nach Verona';
const BETTER = 'Schick das Paket nach Freilassing';

/** Two agents and a router that knows Freilassing is Konrad's: with the misheard town Lukas gets the work. `hears` false: no hearing model here. */
function setup(t: TestContext, hears = true) {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  f.org.add(agent('ag_lukas', 'Lukas', { role: 'Personal manager', template: 'manager', createdAt: 1 }));
  f.org.add(agent('ag_konrad', 'Konrad', { role: 'Warehouse Freilassing', createdAt: 2 }));
  const asked: string[] = [];
  Object.assign(f.services, models([LOCAL]), {
    stt: { state: () => 'ready' },
    decisions: {
      available: () => true,
      decide: async (request: DecisionRequest) => {
        const work = /Title: (.*)/.exec(request.context ?? '')?.[1] ?? '';
        asked.push(work);
        const name = work.includes('Freilassing') ? 'Konrad' : 'Lukas';
        return { choice: request.options!.find((option) => option.startsWith(name)), confidence: 0.9, reason: `${name}.`, by: 'test' };
      },
    },
  });
  let better: (text: string) => void = () => undefined;
  const heard = new Promise<string>((resolve) => { better = resolve; });
  if (hears) new VoiceRetake(() => f.services, async () => ({ text: said(await heard), modelId: 'ollama:hears', paid: false }));
  const owner = new TestClient(f.server, OWNER);
  /** What is under way runs on, without a timer: the tests that hold the clock use it too. */
  const settle = async () => { for (let i = 0; i < 60; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const sound = async () => (await owner.call<{ id: string }>('files.upload', { name: 'dictation.wav', mime: 'audio/wav', dataBase64: wav(1) })).id;
  const say = async (text: string, fileId: string) => (await owner.call<AddLineResult>('tasks.addLine', {
    text, clientId: 'spoken', attachments: [{ fileId }], from: 'phone', marks: { dictated: [{ start: 0, end: text.length, file: fileId }] },
  })).tasks[0]!.id;
  const owns = (id: string) => { const task = f.tasks.get(id)!; return [task.assigneeKind, task.assigneeId]; };
  const steps = (id: string) => f.services.db.all<{ title: string }>('SELECT title FROM tasks WHERE parent_id = ? ORDER BY rowid', [id]).map((row) => row.title);
  return { ...f, owner, asked, better, settle, sound, say, owns, steps };
}

/** Holds setTimeout: only `tick` lets time pass. */
function held(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return (ms: number) => t.mock.timers.tick(ms);
}

test('a spoken to-do stands at once, and its owner is picked by the better words, not by the misheard town', async (t) => {
  const f = setup(t);
  const file = await f.sound();
  const pass = held(t);
  const id = await f.say(FAST, file);
  assert.equal(f.tasks.get(id)!.title, FAST, 'it stands with the first words');
  pass(0);
  await f.settle();
  pass(5_000);
  await f.settle();
  assert.deepEqual(f.asked, [], 'nobody is asked who gets it while its words are heard again');
  f.better(BETTER);
  await f.settle();
  assert.deepEqual(f.asked, [BETTER]);
  assert.deepEqual(f.owns(id), ['agent', 'ag_konrad']);
  assert.equal(f.tasks.get(id)!.title, BETTER);
});
