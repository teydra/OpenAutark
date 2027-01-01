// Nothing lasting is pressed while the person still speaks.
// Owns: that a word fell (moonwalk.warm `ends`), the wait in front of a step nothing takes back, and when a place counts as silent.
// Never: where a command ends (main/moon-talk.test.ts, android MoonTalkTest.java).
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { PC_PLACE, silence, wordFell, wordsTaken } from '../../../src/runtime/moonwalk/still-speaking.ts';
import { register } from '../../../src/runtime/rpc/handlers/moonwalk.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { cleanupB055 } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { company } from './ask-company.ts';
import { A, B, F, play } from './job-stage.ts';

after(cleanupB055);

const OWNER: ClientScope = { kind: 'owner', person: true };

function warm(services: RuntimeServices) {
  const table = new HandlerTable();
  register(table);
  return async (params: object, scope = OWNER): Promise<object> => await table.get('moonwalk.warm')!.handler(params as never,
    { scope, services, extras: {} as never, topics: new Set(), signal: new AbortController().signal, secure: true } as unknown as HandlerContext) as object;
}

test('each word the ear tells of holds such a step back, on the PC and on the phone it was said to', async () => {
  const h = await company([entered('acc_key', 'anthropic')], {});
  const services = Object.assign(h.services as RuntimeServices, { devices: { list: () => [{ id: 'dev_phone', name: 'Pixel', kind: 'phone' }] } });
  const tell = warm(services);
  const held = async (place: string): Promise<boolean> => { const from = performance.now(); wordsTaken(services, place); await silence(services, place); return performance.now() - from >= 400; };
  assert.deepEqual(await tell({ pc: true, words: 'Klick auf Speichern', ends: true }), { ready: true });
  assert.deepEqual([await held('dev_phone'), await held(PC_PLACE)], [false, true]);
  assert.deepEqual(await tell({ words: 'Klick auf Speichern', ends: true }, { kind: 'device', deviceId: 'dev_phone', secure: true }), { ready: true });
  assert.equal(await held('dev_phone'), true);
  await assert.rejects(tell({ pc: true, ends: true }), { code: 'bad_request' });
});

test('where no account can work the words are the other machine\'s, so it is told', async () => {
  const h = await company([], {});
  assert.deepEqual(await warm(h.services as RuntimeServices)({ pc: true, words: 'Klick auf Speichern', ends: true }), { ready: false });
});

test('a place is silent a moment after the last word, and only once a job has it', async () => {
  const s = {} as RuntimeServices;
  const took = async (): Promise<number> => { const from = performance.now(); await silence(s, PC_PLACE); return performance.now() - from; };
  assert.ok(await took() < 40, 'nobody spoke: an agent\'s job and a typed one wait for nothing');
  wordFell(s, PC_PLACE);
  wordsTaken(s, PC_PLACE);
  wordFell(s, 'dev_phone');
  const calm = await took();
  assert.ok(calm >= 650 && calm < 2500, `taken: ${calm}`);
  wordFell(s, PC_PLACE);
  setTimeout(() => wordsTaken(s, PC_PLACE), 1000);
  assert.ok(await took() >= 990, 'words on their way to the job are waited for');
});

test('what nothing takes back waits until they are silent; the rest goes on meanwhile', async () => {
  const at: string[][] = [];
  const site = A([B('Details'), B('Delete')]);
  const r = await play(site, ['100', '101', 'x "gone"'], { job: 'Open the details and delete it', url: null, silence: async () => { at.push([...site.done]); } });
  assert.equal(at.length, 1, 'one wait, for the one step');
  assert.ok(at[0]!.some((one) => one.includes('Details')) && !at[0]!.some((one) => one.includes('Delete')), `it stood still before the press: ${at[0]}`);
  assert.ok(r.done.some((one) => one.includes('Delete')), r.done.join(' ; '));
});

test('they go on while such a step waits: it is not pressed, and the worker reads the new words first', async () => {
  let say: (text: string) => void = () => {};
  const site = A([B('Delete'), F('Name')]);
  const r = await play(site, ['100', 'x "left as it was"'], { job: 'Delete it', url: null, listen: (take) => { say = take ?? say; }, silence: async () => { say('no, leave it'); } });
  assert.deepEqual(r.done.filter((one) => one.includes('Delete')), []);
  assert.equal(r.worker, 2);
  assert.match(r.messages.filter((one) => one.role === 'user').at(-1)!.content, /no, leave it/);
});
