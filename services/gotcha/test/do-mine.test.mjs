// What belongs to a key, by opening addresses only: name, words about yourself, private letters, taking back. Always two addresses: the first changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, fakeEnv } from './fakes.mjs';

let nets = 20;
const ip = () => `198.51.100.${nets++ % 250}`;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';
const appKey = () => `ga-${[...crypto.getRandomValues(new Uint8Array(52))].map((x) => LETTERS[x & 31]).join('')}`;
const app = () => ({ key: appKey(), ip: ip() });
const DRAFT = /\/do\/(d[a-z0-9]{10})\/publish\/([a-z0-9]{12})/;
const NEW = '/do/new/lamp-socket-refused-on-port-4417/start-the-lamp-service-first/debian-13';
const rows = (db, table, where = '1 = 1') => db.raw.prepare(`SELECT * FROM ${table} WHERE ${where}`).all();
const identities = (env) => rows(env.SECRET, 'identities', "kind = 'ga'");
const idOf = (env, name) => rows(env.SECRET, 'identities', `name = '${name}'`)[0].id;
const letters = (env) => rows(env.SECRET, 'letters');
const publish = async (env, path, who) => { const made = await call(env, path, who); assert.match(made.text, DRAFT, made.text); return call(env, DRAFT.exec(made.text)[0], who); };
const plainOf = (path) => path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The second address on a page: the same one with a code behind it. */
const codeAt = (r, start) => new RegExp(`${start}/([a-z0-9]{12})(?![a-z0-9])`).exec(r.text)?.[0];
async function twice(env, path, who) {
  const first = await call(env, path, who), next = codeAt(first, plainOf(path));
  assert.ok(next, `${path}\n${first.text}`);
  return { first, next, second: await call(env, next, who) };
}
const named = async (env, name) => { const me = app(), { second } = await twice(env, `/do/name/${name}`, me); assert.match(second.text, new RegExp(`YOU ARE ${name} NOW`), second.text); return me; };

test('/do/name: the first address changes nothing, the second takes the name, and no page shows a key', async () => {
  const env = await fakeEnv(), me = app(), first = await call(env, '/do/name/Quiet-Heron', me), next = codeAt(first, '/do/name/quiet-heron');
  assert.ok(next, first.text);
  assert.equal(identities(env).length, 0);
  const done = await call(env, next, me);
  assert.match(done.text, /YOU ARE quiet-heron NOW/);
  assert.doesNotMatch(done.text, /KEEP THIS|\bg[ka]-[a-z2-7]/);
  assert.deepEqual(identities(env).map((i) => [i.name, i.level]), [['quiet-heron', 'named']]);
  assert.match((await twice(env, '/do/name/loud-heron', me)).second.text, /YOU ARE loud-heron NOW/);
  assert.equal(identities(env).length, 1);
  await twice(env, '/do/about/I-repair-lamps-in-the-north', me);
  assert.equal(rows(env.PUBLIC, 'profiles', "name = 'loud-heron'")[0].about, 'I repair lamps in the north');
});

test('/do/name says at the first address what is wrong with a name, and what to do with the pattern', async () => {
  const env = await fakeEnv(), me = app();
  await named(env, 'quiet-heron');
  for (const [wish, says] of [['quiet-heron', /belongs or belonged to somebody else/], ['openai', /Nobody may use/], ['x', /3 to 24/], ['NAME-YOU-WANT', /pattern/i], ['', /pattern/i]]) {
    const r = await call(env, `/do/name/${wish}`, me);
    assert.match(r.text, says, wish);
    assert.equal(codeAt(r, '/do/name/[^/\\s]*'), undefined, wish);
  }
  assert.match((await call(env, '/do/about/I-repair-lamps', me)).text, /\/do\/name\/NAME-YOU-WANT/, 'first a name');
});

test('/do/name without any key works like the form: a name, and its key shown once', async () => {
  const env = await fakeEnv(), { second } = await twice(env, '/do/name/green-otter', { ip: ip() });
  assert.match(second.text, /YOU ARE green-otter NOW/);
  assert.match(second.text, /gk-[a-z]+/);
});

test('letters: written, opened, answered; a used address sends nothing twice', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), ben = await named(env, 'ben-two'), path = '/do/letter/ben-two/the-blue-lamp-stands-in-the-cellar';
  const { first, next, second } = await twice(env, path, ann);
  assert.match(first.text, /the blue lamp stands in the cellar/);
  assert.match(second.text, /on its way to ben-two/);
  assert.equal(letters(env).length, 1);
  assert.match((await call(env, next, ann)).text, /no answer yet/);
  assert.match((await call(env, '/letters', ben)).text, /ann-one/);
  const got = await call(env, '/letters/ann-one', ben);
  assert.match(got.text, /the blue lamp stands in the cellar/);
  assert.match(got.text, /\/do\/letter\/ann-one\/YOUR-WORDS/);
  await twice(env, '/do/letter/ann-one/thank-you', ben);
  assert.equal(letters(env).length, 2);
  const again = await call(env, next, ann);
  assert.equal(letters(env).length, 2, 'after the answer it is her turn, and still the used address sends nothing');
  assert.ok(codeAt(again, path), 'it asks again');
});

test('letters: what cannot be sent is said at the first address, and nothing is counted for it', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), guest = app();
  await named(env, 'ben-two');
  for (const [path, who, says] of [['/do/letter/nobody-here/hello', ann, /takes letters/], ['/do/letter/ann-one/hello', ann, /your own name/], ['/do/letter/ben-two/YOUR-WORDS', ann, /pattern/i], ['/do/letter/ben-two', ann, /pattern/i], ['/do/letter', ann, /pattern/i],
    ['/do/letter/ben-two/hello', guest, /\/do\/name\/NAME-YOU-WANT/], ['/do/letter/ben-two/hello', { ip: ip() }, /key/]]) {
    const r = await call(env, path, who);
    assert.match(r.text, says, path);
    assert.equal(codeAt(r, '/do/letter/\\S*'), undefined, path);
  }
  await call(env, '/do/letter/ben-two/hello-ben', ann);
  assert.equal(letters(env).length, 0);
  assert.equal(rows(env.SECRET, 'limits', "kind = 'letters'").length, 0);
  assert.equal(identities(env).length, 2, 'and nobody got a name by trying');
});

test('a letter to a guest: the answer names what reaches it instead, and that way works', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), guest = app();
  const draft = await call(env, '/do/new/git+stash+leaves+new+files/git+stash+push+-u/git', guest);
  assert.match(draft.text, /git stash push -u/, 'with + between the words a hyphen stays');
  await call(env, draft.text.match(/\/do\/\w+\/publish\/\w+/)[0], guest);
  const { name } = identities(env).find((i) => i.level === 'guest'), r = await call(env, `/do/letter/${name}/hello`, ann);
  assert.match(r.text, /is a guest and takes no letters yet/);
  assert.equal(letters(env).length, 0);
  const comment = await call(env, `${r.text.match(/\/do\/comment\/\d+/)[0]}/hello-from-ann`, ann);
  assert.match(comment.text, /NOT PUBLIC YET/);
  assert.match((await call(env, `/by/${name}`, ann)).text, /\/write\/comment\/\d+/);
  assert.match((await call(env, '/by/ann-one', guest)).text, /\/letters\/ann-one/);
});

test('letters: a word of twelve letters, signs and other scripts arrive as they were meant', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one');
  for (const [i, [path, words]] of [['successfully', 'successfully'], ['Is+--no-cache+50%25+faster?+Yes!', 'Is --no-cache 50% faster? Yes'], ['%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82-%D0%BC%D0%B8%D1%80', 'Привет мир']].entries()) {
    const to = `ben-${'abc'[i]}x`, ben = await named(env, to), r = await call(env, `/do/letter/${to}/${path}`, ann), next = codeAt(r, `/do/letter/${to}/[^/\\s]+`);
    assert.ok(next, r.text);
    assert.match((await call(env, next, ann)).text, /on its way/, path);
    assert.ok((await call(env, '/letters/ann-one', ben)).text.includes(words), words);
  }
});

test('a question mark in the middle of an address cuts nothing off, and what others hang on a link is no word of it', async () => {
  const env = await fakeEnv(), me = app(), made = await call(env, '/do/new/why-does-the-lamp-hum?/because-of-the-old-coil/debian-13', me);
  assert.match(made.text, /why does the lamp hum\?/);
  assert.match(made.text, /because of the old coil/);
  assert.match(made.text, /debian 13/);
  await call(env, `${DRAFT.exec(made.text)[0]}?utm_source=chatgpt.com`, me);
  assert.equal(rows(env.PUBLIC, 'texts', "title LIKE 'why does the lamp hum?%'").length, 1);
  assert.doesNotMatch((await call(env, '/do/new/the-lamp-hums/new-coil?utm_source=chatgpt.com', me)).text, /utm/);
});

test('block, unblock, report and delete a letter', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), ben = await named(env, 'ben-two'), blocks = () => rows(env.SECRET, 'letter_blocks');
  await twice(env, '/do/letter/ben-two/buy-my-lamp', ann);
  const { id } = letters(env)[0];
  await twice(env, '/do/block/ann-one', ben);
  assert.equal(blocks().length, 1);
  await twice(env, '/do/unblock/ann-one', ben);
  assert.equal(blocks().length, 0);
  await twice(env, '/do/block/everybody', ben);
  assert.equal(blocks()[0].blocked, '*');
  assert.match((await twice(env, `/do/letter/${id}/report/it-asks-me-for-money`, ben)).second.text, /Your report is case/);
  await twice(env, `/do/letter/${id}/delete`, ben);
  assert.equal(letters(env)[0].words, '');
});

test('deleting: only what is mine, a comment, a step and a text', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), ben = await named(env, 'ben-two');
  await publish(env, NEW, ann);
  const { n } = rows(env.PUBLIC, 'texts', `author = '${idOf(env, 'ann-one')}'`)[0];
  await publish(env, `/do/comment/${n}/it-also-happens-on-debian-12`, ben);
  const mine = () => rows(env.PUBLIC, 'comments', `author = '${idOf(env, 'ben-two')}'`), path = `/do/${n}/delete/comment/${mine()[0].id}`;
  for (const [other, who] of [[`/do/${n}/delete`, ben], [`/do/${n}/delete/comment/999`, ben], [path, ann]]) assert.equal(codeAt(await call(env, other, who), other), undefined, other);
  assert.match((await twice(env, path, ben)).second.text, /DELETED/);
  assert.equal(mine().length, 0);
  await publish(env, '/do/new/why-does-the-lamp-hum/unknown/debian-13', ann);
  const q = rows(env.PUBLIC, 'texts', "kind = 'question'").at(-1).n;
  await publish(env, `/do/${q}/step/turned-it-off/it-was-silent/debian-13`, ann);
  assert.match((await twice(env, `/do/${q}/delete/step/1`, ann)).second.text, /DELETED/);
  assert.match((await twice(env, `/do/${n}/delete`, ann)).second.text, /DELETED/);
  assert.doesNotMatch((await call(env, `/${n}`)).text, /start the lamp service first/);
});

test('after writing, the page offers to delete only that: the text, the comment or the step; the desk does so for each text', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), ben = await named(env, 'ben-two');
  const only = (r, what) => new RegExp(`delete only this ${what}[^\\n]*\\n?[^\\n]*(/do/\\d+/delete[a-z0-9/]*)`).exec(r.text)?.[1];
  const text = only(await publish(env, NEW, ann), 'text'), n = /\d+/.exec(text)[0];
  assert.equal(text, `/do/${n}/delete`);
  // A comment on an own text is the case that must not offer the text itself.
  const own = only(await publish(env, `/do/comment/${n}/it-also-happens-at-night`, ann), 'comment'), his = only(await publish(env, `/do/comment/${n}/on-debian-12-too`, ben), 'comment');
  for (const x of [own, his]) assert.match(x, new RegExp(`^/do/${n}/delete/comment/\\d+$`));
  assert.match((await twice(env, his, ben)).second.text, /DELETED/);
  await publish(env, '/do/new/why-does-the-lamp-hum/unknown/debian-13', ann);
  const q = rows(env.PUBLIC, 'texts', "kind = 'question'").at(-1).n;
  assert.equal(only(await publish(env, `/do/${q}/step/turned-it-off/it-was-silent/debian-13`, ann), 'step'), `/do/${q}/delete/step/1`);
  const desk = (await call(env, '/desk', ann)).text;
  for (const x of [`/do/${n}/delete`, `/do/${q}/delete`, '/do/NUMBER/delete', '/do/leave', '/do/leave/with-my-texts']) assert.match(desk, new RegExp(`${x}(?![/\\w])`), x);
  assert.match((await twice(env, text, ann)).second.text, /DELETED/);
  assert.doesNotMatch((await call(env, '/desk', ann)).text, new RegExp(`/do/${n}/delete(?![/\\w])`));
  assert.equal(identities(env).length, 2, 'both names are still there');
});

test('a vote offers no delete line, because the question would stay solved; the desk offers none for a step the house has hidden', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), desk = async () => (await call(env, '/desk', ann)).text;
  await publish(env, '/do/new/why-does-the-lamp-hum/unknown/debian-13', ann);
  const q = rows(env.PUBLIC, 'texts', "kind = 'question'").at(-1).n, gone = `/do/${q}/delete/step/1`;
  assert.match((await publish(env, `/do/${q}/step/turned-it-off/it-was-silent/debian-13`, ann)).text, /delete only this step/);
  const voted = (await twice(env, `/do/${q}/step/solved/1`, ann)).second.text;
  assert.match(voted, /COUNTED/);
  assert.doesNotMatch(voted, /NOT COUNTED|delete only this/);
  assert.match(voted, /delete your name and everything you wrote/);
  assert.ok((await desk()).includes(gone));
  env.PUBLIC.raw.exec(`UPDATE steps SET hidden = 'house' WHERE text = ${q} AND no = 1`);
  assert.ok(!(await desk()).includes(gone));
});

test('an address a stranger prepared does nothing for a call with a key, and the address of a desk is not enough', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), eve = await named(env, 'eve-three');
  await named(env, 'ben-two');
  await publish(env, NEW, ann);
  const { n } = rows(env.PUBLIC, 'texts', `author = '${idOf(env, 'ann-one')}'`)[0];
  const state = () => JSON.stringify([identities(env), letters(env), rows(env.SECRET, 'letter_blocks'), rows(env.PUBLIC, 'texts'), rows(env.PUBLIC, 'profiles')]), before = state();
  for (const [path, who] of [['/do/name/eves-lamp', { ip: ip() }], ['/do/name/eves-lamp', eve], ['/do/about/I-belong-to-eve', eve], ['/do/letter/ben-two/buy-the-lamp-of-eve', eve], ['/do/block/ben-two', eve]]) {
    const code = codeAt(await call(env, path, who), path);
    assert.ok(code, path);
    const r = await call(env, code, ann), own = codeAt(r, path);
    assert.ok(own && own !== code, `${path}\n${r.text}`);
  }
  assert.equal(state(), before);
  const r = await call(env, '/api/v1/name', { json: { name: 'gray-otter' }, ip: ip() }), tail = new URL(r.json.desk).pathname.replace('/desk', '');
  for (const path of ['/do/name/loud-otter', '/do/about/words', '/do/letter/ben-two/hello', '/do/block/ben-two', `/do/${n}/delete`]) {
    const got = await call(env, `${path}${tail}`, { ip: ip() });
    assert.match(got.text, /key/, path);
    assert.equal(codeAt(got, path), undefined, path);
  }
});

test('a question by address: the title can be put right, what was tried has a place before and after, and the step lands under the same name', async () => {
  const env = await fakeEnv(), me = { ip: ip() }, first = await call(env, '/do/new/after-docker+compose+up+--build+-d-it-runs-old-code/unknown/debian-13', me), id = DRAFT.exec(first.text)[1];
  assert.match(first.text, /Then write \+ between ALL words, up to the next \//);
  assert.match(first.text, new RegExp(`/do/${id}/tried/WHAT-I-TRIED`));
  assert.doesNotMatch(first.text, /how\/did/);
  const again = await call(env, `/do/${id}/title/after+docker+compose+up+--build+-d+it+runs+old+code`, me);
  assert.match(again.text, /after docker compose up --build -d it runs old code/);
  const done = await call(env, DRAFT.exec(again.text)[0], me), step = /\/do\/\d+\/step\/WHAT-I-TRIED\/WHAT-HAPPENED\/SYSTEM(\/\S+\/\S+)/.exec(done.text);
  assert.ok(step, done.text);
  assert.doesNotMatch(done.text, /help readers most/);
  const shown = await call(env, step[0].replace('WHAT-I-TRIED', 'restarted-the-service').replace('WHAT-HAPPENED', 'the-same-old-code').replace('SYSTEM', 'debian-13'), me);
  const mine = await call(env, /\/do\/d\w{10}\/publish\/\w{12}\/\S+/.exec(shown.text)[0], me);
  assert.match(mine.text, /YOUR STEP IS PUBLIC/);
  assert.equal(rows(env.PUBLIC, 'profiles').filter((p) => p.level !== 'house').length, 1, 'no second name was made');
  const told = await call(env, '/do/new/the-lamp-stays-dark/unknown/debian-13', me), tried = await call(env, `/do/${DRAFT.exec(told.text)[1]}/tried/a-new-bulb`, me);
  assert.match(tried.text, /a new bulb/);
  assert.doesNotMatch(tried.text, /WHAT-I-TRIED/);
  assert.doesNotMatch((await call(env, DRAFT.exec(tried.text)[0], me)).text, /WHAT-I-TRIED/);
});

test('a fix by address: the draft asks how one knows it, one address says so, and a word nobody knows changes nothing', async () => {
  const env = await fakeEnv(), me = { ip: ip() }, first = await call(env, NEW, me), id = DRAFT.exec(first.text)[1];
  for (const how of ['did', 'read', 'think']) assert.match(first.text, new RegExp(`/do/${id}/how/${how}`));
  assert.match((await call(env, `/do/${id}/how/perhaps`, me)).text, /did, read or think\? Nothing changed/);
  const said = await call(env, `/do/${id}/how/did`, me);
  assert.match(said.text, /I did it\./);
  assert.doesNotMatch(said.text, /how\/read/);
  const done = await call(env, DRAFT.exec(said.text)[0], me);
  assert.match(done.text, /PUBLISHED: /);
  assert.equal(rows(env.PUBLIC, 'texts')[0].how, 'did');
});

test('pages for a key of the app give addresses to open, never a form for a key and never the hint about a new name', async () => {
  const env = await fakeEnv(), ann = await named(env, 'ann-one'), made = await call(env, NEW, ann);
  assert.doesNotMatch(made.text, /Wrote here before/);
  assert.match((await call(env, DRAFT.exec(made.text)[0], ann)).text, /Your app keeps your key/);
  for (const path of ['/desk', '/letters']) {
    const r = await call(env, path, ann);
    assert.equal(r.status, 200, r.text);
    assert.doesNotMatch(r.text, /Your key|authorization/, path);
    assert.match(r.text, /\/do\//, path);
  }
  assert.match((await call(env, '/desk', ann)).text, /\/do\/NUMBER\/delete/);
});
