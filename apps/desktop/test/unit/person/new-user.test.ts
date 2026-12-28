// A device without a company (runtime/person/home.ts): "Create user" saves the name and the picture first and makes the My ID
// after it, and "Connect to my other device" is remembered until the person goes back from it. The real wiring and handlers.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { readHome, writeHome } from '../../../src/host/user-home.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import { localProfile } from '../../../src/runtime/root/profiles.ts';
import { longOf, personNumberOf } from '../../../src/shared/person/index.ts';
import { ANNA, open, root, TWO, WINDOW, type Company, type Root } from './app.ts';

/** Another My ID. */
const NINE = await personNumberOf(await longOf('a'.repeat(43)));
const PICTURE = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

/** The first folder of this PC, not set up yet; `begin`: what was pressed before the app was closed. */
function home(t: TestContext, { begin, at = root(t) }: { begin?: 'new' | 'connect'; at?: Root } = {}): Company & { at: Root; patches: unknown[] } {
  const was = userHomes.on;
  userHomes.on = true;
  t.after(() => { userHomes.on = was; });
  const app = open(t, at);
  writeFileSync(path.join(app.dir, 'settings.json'), '{}'); // nobody has typed a name
  writeHome(app.dir, { user: ANNA, ...(begin ? { begin } : {}) });
  const patches: unknown[] = [];
  Object.assign(app.s, { settings: { update: (patch: unknown) => { patches.push(patch); } } });
  return { ...app, at, patches };
}
const code = (wanted: string) => (error: unknown) => error instanceof WorkforceError && error.code === wanted;

test('a company says nothing of a user without one, and has no user to create', async (t) => {
  const was = userHomes.on;
  t.after(() => { userHomes.on = was; });
  userHomes.on = false;
  const app = open(t, root(t), { seed: TWO });
  assert.equal('home' in await app.get(), false);
  await assert.rejects(app.call('myId.newUser', { name: 'Ada' }), code('unavailable'));
  userHomes.on = true;
  assert.equal('home' in await app.get(), false);
  await assert.rejects(app.call('myId.newUser', { name: 'Ada' }), code('unavailable'));
});

test('create user: name and picture are saved, and the device has its My ID', async (t) => {
  const app = home(t);
  assert.deepEqual((await app.get()).home, {});
  assert.equal((await app.get()).is, 'ask');
  const made = await app.call<Awaited<ReturnType<Company['get']>>>('myId.newUser', { name: '  Ada  ', picture: PICTURE });
  assert.equal(made.is, 'in');
  assert.deepEqual(made.home, { begin: 'new', name: 'Ada' });
  const saved = localProfile(app.s.host.app);
  assert.deepEqual([saved?.id, saved?.name, saved?.photo], [ANNA, 'Ada', PICTURE]);
  assert.deepEqual(app.patches, [{ profile: { name: 'Ada' } }]);
});

test('create user once more changes the name and keeps the My ID', async (t) => {
  const app = home(t);
  await app.call('myId.newUser', { name: 'Ada' });
  const [before] = (await app.get()).devices;
  const made = await app.call<Awaited<ReturnType<Company['get']>>>('myId.newUser', { name: 'Ada L.' });
  assert.equal(made.home?.name, 'Ada L.');
  assert.equal(made.devices[0]!.key, before!.key);
});

test('the user is there also when the My ID cannot be made right now', async (t) => {
  const app = home(t);
  const { myId } = app.s;
  t.mock.method(myId!, 'first', async () => { throw new WorkforceError('unavailable', 'locked'); });
  const made = await app.call<Awaited<ReturnType<Company['get']>>>('myId.newUser', { name: 'Ada' });
  assert.deepEqual(made.home, { begin: 'new', name: 'Ada' });
  assert.match(app.seen.lines.join(), /not made with the new user/);
  t.mock.restoreAll();
  await myId!.start(); // a later look: nobody has to press again
  assert.equal((await app.get()).is, 'in');
});

test('without a name nothing is saved and no My ID is made', async (t) => {
  const app = home(t);
  for (const params of [{ name: '   ' }, { name: '' }, {}, { name: 'x'.repeat(81) }, { name: 'Ada', picture: 'https://example.com/a.png' }]) {
    await assert.rejects(app.call('myId.newUser', params), code('bad_request'), JSON.stringify(params).slice(0, 40));
  }
  assert.equal((await app.get()).is, 'ask');
  assert.equal((await app.get()).home?.name, undefined);
  assert.deepEqual(app.patches, []);
});

test('only the person at this window creates the user', async (t) => {
  const app = home(t);
  for (const scope of [{ kind: 'owner' }, { ...WINDOW, desktop: undefined }, { ...WINDOW, agentId: 'ag_ida00001' }]) {
    await assert.rejects(app.call('myId.newUser', { name: 'Ada' }, scope as never), code('forbidden'));
  }
  assert.equal(readHome(app.dir)?.begin, undefined);
  assert.equal((await app.get()).home?.name, undefined);
});

test('connect stays remembered over a restart until the person goes back', async (t) => {
  const app = home(t);
  await assert.rejects(app.call('myId.connect', { number: '12' }), code('bad_request'));
  assert.equal(readHome(app.dir)?.begin, undefined, 'a wrong number is no beginning');
  await app.call('myId.connect', { number: NINE }).catch(() => undefined);
  assert.deepEqual((await app.get()).home, { begin: 'connect' });
  const back = await app.call<Awaited<ReturnType<Company['get']>>>('myId.cancel');
  assert.deepEqual(back.home, {});
  assert.equal(back.joining, undefined);
  assert.deepEqual(readHome(app.dir), { user: ANNA });
});

test('who has a name already stays with it when a request ends', async (t) => {
  const app = home(t);
  await app.call('myId.newUser', { name: 'Ada' });
  await app.call('myId.connect', { number: NINE, instead: true }).catch(() => undefined);
  await app.call('myId.cancel');
  assert.deepEqual((await app.get()).home, { begin: 'new', name: 'Ada' });
});

test('the folder became a company: no screen for a user without one', async (t) => {
  const app = home(t);
  assert.ok((await app.get()).home);
  writeFileSync(path.join(app.dir, 'settings.json'), JSON.stringify({ onboarding: { step: 'done' } }));
  assert.equal((await app.get()).home, undefined);
});
