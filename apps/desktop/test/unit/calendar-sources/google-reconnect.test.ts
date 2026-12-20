// An expired Google sign-in heals itself as far as the app can: the person gets ONE to-do "Connect Google Calendar again"
// whose button opens the consent; once connected again the to-do ends by itself and the calendar syncs; a consent that
// ended without a connection brings one new to-do, not a stream. A transient token failure is no expiry.
// Owns: checks of runtime/calendar/sources/reconnect-notice.ts and its wiring in index.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup, until } from './google-world.ts';

const reconnectTodos = (w: Awaited<ReturnType<typeof setup>>['w']) => w.tasks.list().filter((task) => task.origin?.label === 'Calendar sign-in');

test('an expired sign-in makes one to-do; its button opens the consent; connected again it ends by itself', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  assert.equal(reconnectTodos(w).length, 0, 'a working calendar asks nothing');

  google.refreshError = 'invalid_grant';
  w.clock.advance(2 * 3_600_000); // the access token expired
  await w.sources.sync(source.id);
  w.clock.advance(60_000);
  await w.sources.sync(source.id);
  await w.sources.sync(source.id);
  const [todo, ...more] = reconnectTodos(w);
  assert.equal(more.length, 0, 'one to-do however often it syncs');
  assert.equal(todo!.title, 'Connect Google Calendar again');
  assert.equal(todo!.assigneeKind, 'human');
  assert.match(todo!.notes ?? '', /expired/);
  assert.equal(todo!.widget?.type, 'confirm');

  google.refreshError = undefined;
  const opened = w.opened.length;
  w.tasks.answer({ taskId: todo!.id, answer: 'Connect again', by: HUMAN_ID });
  await until(() => w.sources.google().waiting === true);
  assert.equal(w.opened.length, opened + 1, 'the button opened the consent in the browser');
  assert.equal(reconnectTodos(w).filter((task) => task.status === 'open').length, 0, 'no second to-do while the consent is open');

  // The person agrees in the browser: Google redirects to the loopback the button opened.
  const state = new URL(w.opened.at(-1)!).searchParams.get('state')!;
  w.loopback.hit(`/?state=${encodeURIComponent(state)}&code=code-1&scope=x`);
  await until(() => !w.sources.google().waiting && w.sources.list('human').some((row) => row.kind === 'google' && row.status === 'ok'));
  assert.equal(reconnectTodos(w).length, 1, 'no new to-do after the connection');
  assert.ok(reconnectTodos(w).every((task) => task.status === 'done'), 'nothing is left open');
});

test('connected again through Settings: the open to-do ends by itself; a cancelled consent asks once more', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  google.refreshError = 'invalid_grant';
  w.clock.advance(2 * 3_600_000);
  await w.sources.sync(source.id);
  assert.equal(reconnectTodos(w).filter((task) => task.status === 'open').length, 1);

  // A consent the person cancels: one new to-do once it ended, not one per change.
  const first = await w.sources.connectGoogle();
  w.loopback.hit(`/?state=${new URL(first.authUrl).searchParams.get('state')}&error=access_denied`);
  await until(() => !w.sources.google().waiting);
  assert.equal(reconnectTodos(w).filter((task) => task.status === 'open').length, 1);
  assert.equal(reconnectTodos(w).length, 1, 'the open to-do still stands; no second one');

  google.refreshError = undefined;
  await connect();
  const todos = reconnectTodos(w);
  assert.equal(todos.filter((task) => task.status === 'open').length, 0);
  assert.equal(todos.at(-1)!.result?.summary, 'Connected again.');
});

test('a calendar removed while it waited for its sign-in drops its to-do', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  google.refreshError = 'invalid_grant';
  w.clock.advance(2 * 3_600_000);
  await w.sources.sync(source.id);
  await w.sources.remove(source.id, 'human');
  const [todo, ...more] = reconnectTodos(w);
  assert.equal(more.length, 0);
  assert.equal(todo!.status, 'dropped');
  assert.equal(todo!.result?.summary, 'The calendar was removed.');
});

test('a token server that fails for a moment is no expiry: no to-do', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  google.refreshError = 'temporarily_unavailable';
  w.clock.advance(2 * 3_600_000);
  const [after] = await w.sources.sync(source.id);
  assert.notEqual(after!.status, 'reconnect');
  assert.equal(reconnectTodos(w).length, 0);
});

test('a to-do the person closed by hand is not made again on every change, but after a day', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  google.refreshError = 'invalid_grant';
  w.clock.advance(2 * 3_600_000);
  await w.sources.sync(source.id);
  const [todo] = reconnectTodos(w);
  w.tasks.finish(todo!.id, { status: 'dropped', summary: 'Not now.' }, HUMAN_ID);
  for (let i = 0; i < 3; i += 1) { w.clock.advance(60_000); await w.sources.sync(source.id); }
  assert.equal(reconnectTodos(w).length, 1, 'no new to-do within the day');
  w.clock.advance(24 * 3_600_000);
  w.sources.reconnect.reconcile(); // the next change of the sources (start, a sync result …)
  assert.equal(reconnectTodos(w).filter((task) => task.status === 'open').length, 1, 'asks once more after a day');
});
