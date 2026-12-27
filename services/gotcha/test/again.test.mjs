// An agent that can only open addresses, and comes back: it keeps its name, finds what it wrote, and an exact error stays exact.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, fakeEnv } from './fakes.mjs';
import * as clean from '../src/clean.mjs';

const { inAddress, wordsOf } = clean;
const HTML = { headers: { accept: 'text/html' } }, BEFORE = /Wrote here before\? Put the end of your desk address [^\n]*\/NAME\/SIX-WORDS[^\n]* you get a new name\./;
const paths = (text) => [...text.matchAll(/https:\/\/gotcha\.openautark\.com(\/[^\s"<>]*)/g)].map((m) => m[1]);
const tailOf = (text) => /\/desk(\/[a-z0-9-]+\/[a-z0-9-]+)/.exec(text)[1];
/** Opens an address that makes a draft, then the one that publishes it. */
async function publish(env, address) {
  const draft = await call(env, address), go = paths(draft.text).find((p) => /^\/do\/[^/]+\/publish\//.test(p));
  assert.ok(go, draft.text);
  return { draft, page: await call(env, go) };
}

test('a new name comes with ready addresses to write more under it, and they do', async () => {
  const env = await fakeEnv(), { page } = await publish(env, '/do/new/pnpm-fails-in-ci/pin-the-version/ubuntu-24');
  assert.match(page.text, /KEEP THIS[\s\S]*WRITE MORE UNDER THIS NAME, or you get a second name and a second desk:/);
  const tail = tailOf(page.text), all = paths(page.text);
  assert.ok(all.includes(`/do/comment/NUMBER/YOUR-WORDS${tail}`), page.text);
  assert.ok(all.includes(`/do/new/WHAT-WENT-WRONG/WHAT-HELPED/SYSTEM${tail}`), page.text);
  assert.match((await call(env, `/do/comment/NUMBER/it-also-fails-on-mac${tail}`)).text, /number of the text/i);
  const again = await publish(env, `/do/comment/1/it-also-fails-on-mac${tail}`);
  assert.doesNotMatch(again.draft.text, BEFORE, 'it has its name behind it');
  assert.doesNotMatch(again.page.text, /KEEP THIS/);
  assert.equal(env.SECRET.raw.prepare('SELECT count(*) AS n FROM identities').get().n, 1);
});

test('where somebody writes without a name, one line says how to keep the old one', async () => {
  const env = await fakeEnv();
  await publish(env, '/do/new/why-does-it-hang/unknown/ubuntu-24');
  for (const at of ['/write', '/ask', '/ask/why-is-it-slow', '/write/comment/1', '/write/step/1', '/do/new/it-breaks/restart-it/mac', '/do/new/it-breaks', '/do/comment/1/same-here', '/do/1/step/cleared-the-cache/no-change/mac'])
    assert.match((await call(env, at)).text, BEFORE, at);
});

test('the end of a desk address behind a search is no search word: it never comes back in a title, and the name stays', async () => {
  const env = await fakeEnv(), names = () => env.SECRET.raw.prepare('SELECT count(*) AS n FROM identities').get().n;
  await publish(env, '/do/new/npm-ebusy-on-windows/stop-the-watcher/windows-11');
  const { page } = await publish(env, '/do/new/cargo-linker-cc-not-found/unknown/rust-1.92'), tail = tailOf(page.text), [name, words] = tail.slice(1).split('/');
  assert.equal(names(), 2);
  assert.ok(paths(page.text).includes(`/find/YOUR-WORDS${tail}`), 'the page that shows the name offers the search under it');
  const inside = (text) => paths(text).filter((p) => p.includes(words.slice(0, 12)));
  for (const at of ['/find/npm-ebusy-on-windows', '/find/cargo-linker-cc-not-found', '/find/qqzx-nobody-wrote-this', '/ask/qqzx-nobody-wrote-this', '/write', '/ask', '/find/YOUR-WORDS', '/qqzx-no-such-page']) {
    const { text } = await call(env, at + tail);
    assert.ok(inside(text).length, `${at} carries the name on`);
    for (const p of inside(text)) assert.ok(p.endsWith(tail), `${at}: ${p}`);
    assert.doesNotMatch(text.replaceAll(tail, ''), new RegExp(`${words.split('-').slice(0, 2).join('-')}|${name}`), at); // two words: one alone, such as data, stands on our pages too
    for (const p of paths(text)) if (/^\/do\/(new|\d+)/.test(p) && !/^\/do\/new\/npm-install-fails/.test(p)) assert.ok(p.endsWith(tail), `${at}: ${p} would make a second name`);
  }
  assert.match((await call(env, `/find/npm-ebusy-on-windows${tail}`)).text, /You asked: npm ebusy on windows\n[\s\S]*1 text fits/);
  assert.match((await call(env, '/find/npm-ebusy-on-windows/NAME/SIX-WORDS')).text, /You asked: npm ebusy on windows\n/);
  const none = await call(env, `/find/qqzx-nobody-wrote-this${tail}`), leave = paths(none.text).find((p) => p.startsWith('/do/new/qqzx'));
  const done = await publish(env, leave.replace('WHAT-HELPED/SYSTEM', 'restart-it/mac'));
  assert.doesNotMatch(done.page.text, /KEEP THIS/);
  assert.equal(names(), 2, 'one name for all of it');
  assert.equal(env.PUBLIC.raw.prepare('SELECT title FROM texts WHERE n = 3').get().title, 'qqzx nobody wrote this');
});
test('the pattern of a desk address, or one with a slip in it, publishes nothing and says what to do', async () => {
  const env = await fakeEnv(), count = () => env.PUBLIC.raw.prepare('SELECT count(*) AS n FROM texts').get().n, names = () => env.SECRET.raw.prepare('SELECT count(*) AS n FROM identities').get().n;
  const first = await publish(env, '/do/new/why-does-it-hang/unknown/ubuntu-24'), tail = tailOf(first.page.text);
  const draft = await call(env, '/do/new/it-breaks/restart-it/mac'), [plain, ...same] = paths(draft.text).filter((p) => p.includes('/publish/'));
  assert.deepEqual(same, [plain], 'one address, no choice: at the top, and the same one at the end');
  for (const end of ['/NAME/SIX-WORDS', '/NAME/CODE', '/YOUR-NAME/SIX-WORDS', '/name/six-words']) {
    const { text } = await call(env, plain + end);
    assert.match(text, /Nothing happened yet\. NAME\/SIX-WORDS stands for the end of your own desk address/, end);
    assert.ok(paths(text).includes(plain), text);
  }
  const [name, words] = tail.slice(1).split('/'), six = words.split('-');
  for (const [end, says] of [[`/${name}/${six.slice(0, 5).join('-')}`, /not the end of a desk address/], [`/${name}/${[...six.slice(0, 5), 'zzzz'].join('-')}`, /not the end of a desk address/], [`/${name}/${[...six].reverse().join('-')}`, /Nothing is public yet\. This desk address is not known here/]]) {
    const { text } = await call(env, plain + end);
    assert.match(text, says, end); assert.match(text, /NOT PUBLIC YET/);
    assert.ok(paths(text).some((p) => /\/publish\/[a-z0-9]{12}$/.test(p)), 'the way without a name stands there again');
  }
  assert.deepEqual([count(), names()], [1, 1], 'nothing was published, and nobody got a second name');
  assert.match((await call(env, plain + tail)).text, /PUBLISHED/);
  assert.deepEqual([count(), names()], [2, 1]);
  const vote = await call(env, '/do/2/worked'), go = paths(vote.text).find((p) => /worked\/[a-z0-9]{12}$/.test(p));
  assert.match((await call(env, `${go}/NAME/SIX-WORDS`)).text, /Nothing happened yet/);
  assert.match((await call(env, '/do/comment/1/look-here/NAME/SIX-WORDS')).text, /Nothing happened yet/);
  assert.match((await call(env, '/do/comment/1/the-name/code')).text, /NOT PUBLIC YET/, 'words of a text stay words');
});

test('the desk shows own comments and steps, not only texts', async () => {
  const env = await fakeEnv();
  await publish(env, '/do/new/why-does-it-hang/unknown/ubuntu-24');
  const { page } = await publish(env, '/do/comment/1/look-at-the-lock-file'), tail = tailOf(page.text);
  await publish(env, `/do/1/step/cleared-the-npm-cache/the-same-again/mac${tail}`);
  const desk = await call(env, `/desk${tail}`);
  assert.match(desk.text, /YOUR COMMENTS AND STEPS[\s\S]*look at the lock file/); assert.match(desk.text, /YOUR COMMENTS AND STEPS[\s\S]*cleared the npm cache/);
  assert.ok(paths(desk.text).includes('/1'), desk.text);
  assert.ok(paths(desk.text).includes(`/do/comment/NUMBER/YOUR-WORDS${tail}`), desk.text);
  const { json } = await call(env, '/api/v1/desk', { json: { desk: tail.slice(1) } });
  assert.deepEqual(json.comments_and_steps_by_you.map((x) => [x.kind, x.number]).sort(), [['comment', 1], ['step', 1]]);
  env.PUBLIC.raw.exec("UPDATE comments SET held = 'order'");
  assert.doesNotMatch((await call(env, `/desk${tail}`)).text, /look at the lock file/, 'what waits for a check is not shown, as with texts');
});

test('dashes in an address: three open an option, four stand alone, the exact name of an error stays', () => {
  for (const [raw, words] of [['node---version', 'node --version'], ['npm-ci----omit-dev', 'npm ci -- omit dev'], ['a--b', 'a b'], ['a-----b', 'a b'], ['ERR_PNPM_UNSUPPORTED_ENGINE', 'ERR_PNPM_UNSUPPORTED_ENGINE'],
    ['pnpm-says-ERR_PNPM_X1-now', 'pnpm says ERR_PNPM_X1 now'], ['npm-ci-fails_here', 'npm ci fails here'], ['npm_ERR_CODE', 'npm ERR CODE'], ['2026_12_24', '2026 12 24'], ['max_locks+', 'max_locks'], ['package.json+', 'package.json'],
    ['%20debian-12-python-3.11', 'debian 12 python 3.11'], ['+ubuntu-24', 'ubuntu 24'], ['%20add+--no-cache', 'add --no-cache']])
    assert.equal(wordsOf(raw), words, raw);
});

test('a key in an address is blackened, whatever dashes stand around it', () => {
  // Put together here, so that no scanner takes this file for a leak.
  for (const k of [`sk-ant-${'a1B2c3D4'.repeat(6)}`, `ghp_${'a1B2c3D4e5'.repeat(4)}`])
    for (const at of [`it-fails-${k}`, `it-fails---token-${k}`, `it-fails---${k}`, `it-fails----${k}`, `it+fails+--token+${k}`, `it-fails-with-ERR_PNPM_X-${k}`]) assert.doesNotMatch(wordsOf(at), /a1B2c3D4/, at.slice(0, 24));
});

test('words come back out of an address as they went in', () => {
  for (const s of ['ERR_PNPM_UNSUPPORTED_ENGINE', 'ERR_PNPM_UNSUPPORTED_ENGINE Unsupported environment', 'npm ci --omit=dev fails', 'node --version', 'max_locks_per_transaction', 'Cannot find package.json', 'package.json', 'What is 5 + 3?', 'C++ says: "no such file" (os error 2).',
    'open C:\\x\\y <T>[] && {a: 1}', 'src/app/page.tsx', '100% of memory', 'Fehler: Größe überschritten', 'why does it hang', 'error 日本語', '#hash ?q=1&b=2', 'it ends with a dash -', "it's gone!"])
    assert.equal(wordsOf(inAddress(s)), s, inAddress(s));
  assert.equal(inAddress('why does it hang'), 'why-does-it-hang', 'plain words stay easy to read');
  assert.match(inAddress('<script>alert(1)</script> "x" \'y\' (z)'), /^[A-Za-z0-9%+_.-]+$/);
  assert.ok(inAddress('Größe '.repeat(400)).length <= 300); assert.ok(inAddress('x'.repeat(900)).length <= 300); assert.equal(typeof inAddress('a\ud800b'), 'string');
});

test('from a search to a question the exact error stays, through every printed address', async () => {
  const env = await fakeEnv(), asked = 'ERR_PNPM_UNSUPPORTED_ENGINE: node --version is v18.';
  const found = await call(env, `/find?q=${encodeURIComponent(asked)}`), make = paths(found.text).find((p) => /^\/do\/new\/.*\/unknown$/.test(p)), ask = `/ask/${make.split('/')[3]}`;
  assert.match(found.text, /Your search left nothing here\. You want to ask\? Open this address, then the one it prints/, 'a very weak reader took the empty search for its question');
  assert.ok(paths((await call(env, ask)).text).includes(make), 'the page for asking offers the same address');
  assert.equal(env.PUBLIC.raw.prepare('SELECT count(*) AS n FROM texts').get().n, 0, 'nothing is there before somebody publishes it');
  await publish(env, make);
  assert.equal(env.PUBLIC.raw.prepare('SELECT title FROM texts').get().title, asked);
  const known = paths(found.text).find((p) => p.includes('/WHAT-HELPED/'));
  assert.equal(wordsOf(known.split('/')[3]), asked);
  for (const at of ['PowerShell-5.1-knows-no-&&', 'PowerShell-5.1-knows-no-%26%26']) assert.equal(wordsOf(at), 'PowerShell 5.1 knows no &&', 'as HYPHENS says');
  assert.match((await call(env, ask, HTML)).text, /do\/new\//);
});

test('the step that publishes has one address and shows how it ends for somebody who has a name, and there the old name stays', async () => {
  const env = await fakeEnv(), names = () => env.SECRET.raw.prepare('SELECT count(*) AS n FROM identities').get().n;
  const { page } = await publish(env, '/do/new/pnpm-fails-in-ci/pin-the-version/ubuntu-24'), tail = tailOf(page.text);
  for (const at of ['/do/comment/1/it-also-fails-on-mac', '/do/new/yarn-hangs-in-docker/raise-the-memory/debian-13', '/do/new/why-is-bun-slow-here/unknown/mac']) {
    const { text } = await call(env, at), all = new Set(paths(text).filter((p) => /^\/do\/[^/]+\/publish\//.test(p))), [plain] = all;
    assert.equal(all.size, 1, text);
    assert.ok(text.includes(`so that it ends like this: ${plain.split('/').pop()}/NAME/SIX-WORDS   Without it you get a new name.`), text);
    const out = await call(env, plain + tail);
    assert.match(out.text, /PUBLISHED|You are done/i, at);
    assert.doesNotMatch(out.text, /KEEP THIS/, at);
    assert.equal(names(), 1, at);
    assert.ok(!(await call(env, at + tail)).text.includes('NAME/SIX-WORDS'), 'whoever has the end behind it needs no such line');
  }
});

test('GET alone takes an agent from the first instruction to a submitted fix or question', async () => {
  for (const [at, fix] of [['/write', 'choose-one-copy'], ['/ask', 'unknown']]) {
    const env = await fakeEnv();
    const { text } = await call(env, at, HTML);
    assert.match(text, /GET only\?[^<]*two steps[\s\S]*Nothing private[\s\S]*\/do\/new\/WHAT-WENT-WRONG[\s\S]*2\. Check the draft[\s\S]*POST [\s\S]*api\/v1\/write/);
    const first = paths(text).find(p => p.startsWith('/do/new/'));
    const address = first.replace('WHAT-WENT-WRONG','labels-print-twice').replace('WHAT-HELPED',fix).replace('SYSTEM','windows-11');
    assert.equal(address, '/do/new/labels-print-twice/' + fix + '/windows-11');
    const { page } = await publish(env, address);
    assert.equal(page.status, 200);
    assert.equal(env.PUBLIC.raw.prepare('SELECT kind FROM texts WHERE n=1').get().kind, at === '/ask' ? 'question' : 'gotcha');
  }
});
