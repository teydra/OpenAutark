// People facts as they come (knowledge/people-facts.ts, 4A9): a line that may hold one goes with the lines before it to the
// helper model; each fact lands in that person's one note under company/people, with its source and day.
// Owns: these assertions only. Never: a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { PEOPLE_FOLDER, PeopleFacts, SYSTEM_FACTS, mayHoldFact } from '../../../src/runtime/knowledge/people-facts.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

type Helper = (request: { system: string; prompt: string; purpose: string }) => Promise<unknown>;

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-people-facts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices & { splitHelper?: Helper };
  const knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  services.knowledge = knowledge;
  services.skills = { list: () => [], every: () => [], indexFor: () => [], get: () => undefined } as unknown as RuntimeServices['skills'];
  const send = (body: string) => h.chats.send({ conversationId: h.chat.id, body, authorId: HUMAN_ID });
  const notes = () => knowledge.memoryFiles(PEOPLE_FOLDER).map((rel) => knowledge.memoryRead(rel)!);
  return { h, knowledge, services, send, notes, facts: new PeopleFacts(() => services) };
}

test('only a line that may hold a people fact asks the model', () => {
  for (const line of ['Ihre Mail ist maria.hees@example.de', 'Ruf ihn an: +49 171 2345678', 'Meine Mutter hat geschrieben', 'my brother lives in Graz', 'Geburtstag am 3. Mai']) {
    assert.ok(mayHoldFact(line), line);
  }
  for (const line of ['Bau das Release 0.3.71', 'Wie spät ist es?', 'Version 2.10.4 is out', 'Schick mir den Bericht',
    'the IP address is wrong', 'Son of a gun, the build failed', 'id 0123456789012345678 failed', 'at 01734700000123456 it ran', 'ts 1734700000000 done']) assert.ok(!mayHoldFact(line), line);
  assert.ok(mayHoldFact('call 030 1234567'), 'a normal phone number still counts');
  assert.ok(mayHoldFact('Her address: anna@example.org'), 'address with a mail still counts');
});

test('the mother\'s mail lands in her one note; a later line adds to it, a known fact does not repeat', async (t) => {
  const { services, send, notes, facts } = world(t);
  const prompts: string[] = [];
  const replies = [
    [{ name: 'Stanislaus\'s mother', relation: 'Mother of Stanislaus', facts: ['Mail: maria.hees@example.de'] }],
    [{ name: 'Maria Hees', relation: 'Mother of Stanislaus', facts: ['Mail: maria.hees@example.de', 'Birthday: 3 May'] }],
    [],
  ];
  services.splitHelper = async (request) => {
    prompts.push(request.prompt);
    assert.equal(request.system, SYSTEM_FACTS);
    return { structured: { people: replies[prompts.length - 1] }, text: '' };
  };
  assert.equal(await facts.capture(send('Bau bitte das Release')), 0);
  assert.equal(prompts.length, 0, 'no fact word: no model');
  assert.equal(await facts.capture(send('Die Mail meiner Mutter ist maria.hees@example.de, speicher sie')), 1);
  assert.match(prompts[0], /Bau bitte das Release\n#\d+ .*: Die Mail meiner Mutter/, 'the lines before go along');
  const [first] = notes();
  assert.equal(first.title, 'Stanislaus\'s mother');
  assert.match(first.text, /^Mother of Stanislaus\.\n- Mail: maria\.hees@example\.de \(chat ".*" #\d+, \d{4}-\d{2}-\d{2}\)$/);
  assert.ok(first.tags?.includes('person'));

  assert.equal(await facts.capture(send('Sie heißt Maria, Geburtstag hat meine Mutter am 3. Mai')), 1);
  const after = notes();
  assert.equal(after.length, 1, 'the same mail: the same person, no second note');
  assert.equal(after[0].text.match(/maria\.hees@example\.de/g)?.length, 1);
  assert.match(after[0].text, /- Birthday: 3 May \(chat/);
  assert.equal(await facts.capture(send('Danke, und die Adresse brauchen wir nicht')), 0);
});

test('a failing or missing model writes nothing; a final line on the bus is taken once', async (t) => {
  const { h, services, send, notes, facts } = world(t);
  services.splitHelper = async () => { throw new Error('quota'); };
  assert.equal(await facts.capture(send('Mein Bruder: tom@example.com')), 0);
  services.splitHelper = false as unknown as Helper;
  assert.equal(await facts.capture(send('Mein Bruder: tom@example.com')), 0);
  let asked = 0;
  services.splitHelper = async () => { asked++; return { structured: { people: [{ name: 'Tom', relation: 'Brother of Stanislaus', facts: ['Mail: tom@example.com'] }] }, text: '' }; };
  facts.start();
  t.after(() => facts.stop());
  const line = send('Mein Bruder Tom: tom@example.com');
  h.bus.emit('message.updated', line as never);
  for (let i = 0; i < 50 && !notes().length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(notes().length, 1);
  assert.equal(asked, 1, 'created and updated: once');
});

test('a line of an invite-only meeting is never noted: a company note is for everybody', async (t) => {
  const { h, services, send, notes, facts } = world(t);
  let asked = 0;
  services.splitHelper = async () => { asked++; return { structured: { people: [{ name: 'Anna', relation: 'Employee', facts: ['Leaves in March'] }] }, text: '' }; };
  h.db.run("UPDATE conversations SET settings = json_set(settings, '$.meeting', 'restricted') WHERE id = ?", [h.chat.id]);
  assert.equal(await facts.capture(send('My mother says Anna is leaving in March')), 0);
  assert.deepEqual([asked, notes().length], [0, 0]);
});
