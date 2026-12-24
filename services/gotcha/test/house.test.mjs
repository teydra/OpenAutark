// Our own commands, tried on the place in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS } from '../jobs/house.mjs';
import { call, fakeEnv } from './fakes.mjs';

const TEXT = { title: 'The printer says PC LOAD LETTER', got: 'it stops', fix: 'put in paper of the size letter', applies: 'old printers' };
const page = (env, key) => new TextDecoder().decode(env.PAGES.files.get(key)?.body ?? new Uint8Array());

test('switches: stop and go', async () => {
  const env = await fakeEnv();
  await COMMANDS.stop(env, 'writing');
  assert.ok((await call(env, '/api/v1/write', { json: TEXT })).status >= 400);
  await COMMANDS.go(env, 'writing'); await COMMANDS.stop(env, 'guests');
  assert.ok((await call(env, '/api/v1/write', { json: TEXT })).status >= 400);
  await COMMANDS.go(env, 'guests');
  assert.equal((await call(env, '/api/v1/write', { json: TEXT })).status, 201);
  await assert.rejects(COMMANDS.stop(env, 'everything'));
});

test('hide, fine, reset, delete', async () => {
  const env = await fakeEnv();
  await call(env, '/api/v1/write', { json: TEXT, ip: '198.51.100.1' });
  const found = async () => (await call(env, '/api/v1/find?q=printer+letter')).json.texts.length;
  await COMMANDS.hide(env, '1');
  assert.doesNotMatch(page(env, '1'), /LOAD LETTER/); assert.equal(await found(), 0);
  await COMMANDS.fine(env, '1');
  assert.match(page(env, '1'), /LOAD LETTER/); assert.equal(await found(), 1);
  await call(env, '/api/v1/did', { json: { number: 1, result: 'worked' }, ip: '203.0.113.8' });
  assert.match(page(env, '1'), /WORKED FOR 1 OTHER/);
  await COMMANDS.reset(env, '1');
  assert.match(page(env, '1'), /NOT CONFIRMED YET/);
  await COMMANDS.delete(env, '1');
  assert.doesNotMatch(page(env, '1'), /LOAD LETTER/); assert.equal(await found(), 0);
  await COMMANDS.fine(env, '1');
  assert.doesNotMatch(page(env, '1'), /LOAD LETTER/);
  await assert.rejects(COMMANDS.hide(env, 'x'));
});

test('cases: list, decide, answer', async () => {
  const env = await fakeEnv();
  const { key } = (await call(env, '/api/v1/write', { json: TEXT })).json;
  const { json } = await call(env, '/api/v1/report', { json: { number: 1, why: 'This is an advert.', name: 'Someone' }, ip: '203.0.113.8' });
  const list = await COMMANDS.cases(env);
  assert.match(list, new RegExp(json.case)); assert.doesNotMatch(list, /advert|Someone/);
  await COMMANDS.decide(env, json.case, 'hidden', 'It is an advert.');
  assert.doesNotMatch(page(env, '1'), /LOAD LETTER/);
  assert.equal(await COMMANDS.cases(env), 'nothing open');
  assert.equal((await call(env, '/api/v1/report', { json: { case: json.case, why: 'It is no advert.' } })).status, 403, 'only the writer, with the key');
  assert.equal((await call(env, '/api/v1/report', { json: { case: json.case, why: 'It is no advert.' }, key })).status, 200);
  assert.match(await COMMANDS.cases(env), /objection/);
  await COMMANDS.answer(env, json.case, 'We looked again. It stays hidden.');
  assert.match((await call(env, `/report/${json.case}`)).text, /It stays hidden/);
});
