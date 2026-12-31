// A command starts at the word that completes it, and nothing lasting is pressed while the person still speaks.
// Owns: what the cutter's file says to a few lines, the pause the ear gets from it (moonwalk.warm `ends`), the wait in front of a step
// nothing takes back, and when a place counts as silent. Never: the ear itself (main/moon-talk.test.ts, android MoonTalkTest.java).
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { overAfter, readNet, sureOf } from '../../../src/runtime/moonwalk/cut.ts';
import { PC_PLACE, silence, wordFell, wordsTaken } from '../../../src/runtime/moonwalk/still-speaking.ts';
import { register } from '../../../src/runtime/rpc/handlers/moonwalk.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { cleanupB055 } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { RESOURCES } from '../store/helpers.ts';
import { company } from './ask-company.ts';
import { A, B, F, play } from './job-stage.ts';

after(cleanupB055);

const paths = { resources: RESOURCES };

test('the cutter says what its training said, and only a complete command gets a short pause', () => {
  const net = readNet(path.join(RESOURCES, 'moonwalk', 'cut.bin'));
  const known: Array<[words: string, sure: number, over: number | undefined]> = [
    ['Öffne den Kalender', 1.01, 200], ['Öffne den Kalender und', -5.73, undefined], ['Klick auf Speichern', 3.11, 200],
    ['Mach das Fenster zu', 2.43, 200], ['Search for cheap flights to Rome', -0.79, 200], ['Open Paint and', -5.02, undefined],
    ['Set the volume to 45', -1.12, 400], ['Set the volume to 45 percent.', 3.6, 200], ['Delete the third', -3.85, undefined], ['Delete the third row', -0.14, 200],
  ];
  const services = { paths, log: { warn: () => assert.fail('the file is there') } } as unknown as RuntimeServices;
  for (const [words, sure, over] of known) {
    assert.ok(Math.abs(sureOf(net, words)! - sure) < 0.01, `${words}: ${sureOf(net, words)}`);
    assert.equal(overAfter(services, words), over, words);
  }
  assert.equal(sureOf(net, ' … '), undefined);
});

test('without its file every command ends by silence, and the log says so once', () => {
  let warned = 0;
  const services = { paths: { resources: path.join(RESOURCES, 'not here') }, log: { warn: () => { warned++; } } } as unknown as RuntimeServices;
  assert.deepEqual([overAfter(services, 'Klick auf Speichern'), overAfter(services, 'Klick auf Speichern')], [undefined, undefined]);
  assert.equal(warned, 1);
});

const OWNER: ClientScope = { kind: 'owner', person: true };

function warm(services: RuntimeServices) {
  const table = new HandlerTable();
  register(table);
  return async (params: object, scope = OWNER): Promise<{ ready: boolean; over?: number }> => await table.get('moonwalk.warm')!.handler(params as never,
    { scope, services, extras: {} as never, topics: new Set(), signal: new AbortController().signal, secure: true } as unknown as HandlerContext) as { ready: boolean; over?: number };
}

test('the ear hears how long a pause ends these words; an answer to a job\'s question keeps the long one', async () => {
  const h = await company([entered('acc_key', 'anthropic')], {});
  const services = Object.assign(h.services as RuntimeServices, { paths: { ...h.services.paths, ...paths }, secrets: { redact: (s: string) => s }, devices: { list: () => [{ id: 'dev_phone', name: 'Pixel', kind: 'phone' }] } });
  const ask = warm(services);
  assert.deepEqual(await ask({ pc: true, words: 'Klick auf Speichern', ends: true }), { ready: true, over: 200 });
  assert.deepEqual(await ask({ words: 'Klick auf Speichern', ends: true }, { kind: 'device', deviceId: 'dev_phone', secure: true }), { ready: true, over: 200 }, 'a phone the same');
  assert.deepEqual(await ask({ pc: true, words: 'Open Paint and', ends: true }), { ready: true });
  await assert.rejects(ask({ pc: true, ends: true }), { code: 'bad_request' });
  const job = moonLiveOf(services).begin({ job: 'Save it', step: 'reading' });
  assert.equal((await ask({ pc: true, words: 'Klick auf Speichern', ends: true })).over, 200, 'into a running job too');
  job.ask('Which one?');
  assert.deepEqual(await ask({ pc: true, words: 'Klick auf Speichern', ends: true }), { ready: true });
});

test('where no account can work the words are the other machine\'s, so it is asked', async () => {
  const h = await company([], {});
  assert.deepEqual(await warm(Object.assign(h.services as RuntimeServices, { paths: { ...h.services.paths, ...paths } }))({ pc: true, words: 'Klick auf Speichern', ends: true }), { ready: false });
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
