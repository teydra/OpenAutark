// The answer to a request, against a small GitHub of our own: what is merged, and each kind that must fail with its
// sentence; then what a stranger could try between the check and the merge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listing, PAGE, STORE, world } from './fake-github.mjs';

const worlds = [];
const fresh = (options) => { const w = world(options); worlds.push(w); return w; };
test.after(() => { for (const w of worlds) w.clean(); });

const FILE = 'plugins/maria-k.my-day.json';
const LISTING = listing('maria-k/my-day');
/** maria-k has a plugin and opens a request for it. */
function maria(files = PAGE('My day'), request = { [FILE]: LISTING }, over) {
  const w = fresh();
  w.repo('maria-k/my-day', files);
  return { w, number: w.request('maria-k', request, over) };
}
async function refused(w, number, sentence) {
  assert.equal(await w.answer(number), 'refused');
  assert.match(w.said(number), sentence);
  assert.equal(w.pulls.get(number).merged, false);
}

test('a plugin that keeps the rules is merged at the commit that was checked, and its author hears what happens next', async () => {
  const { w, number } = maria({ ...PAGE('My day'), 'plugin.ts': 'export default () => {};\n', 'plugin.json': '{ "internet": true }' });
  const { head } = w.pulls.get(number);
  assert.equal(await w.answer(number), 'merged');
  const pull = w.pulls.get(number);
  assert.deepEqual(pull.merge, { sha: head, merge_method: 'squash', commit_title: 'Add maria-k.my-day', commit_message: '' });
  const said = w.said(number);
  assert.match(said, /let in as `maria-k\.my-day`: `My day`/);
  assert.match(said, /can send to the internet; it runs a program that can do everything on the PC/);
  assert.match(said, /Nobody has read your code/);
  assert.doesNotMatch(said, /\b(safe|verified|checked)\b/i);
});

test('capital letters in the login and the repository are no mistake', async () => {
  const w = fresh();
  w.repo('Maria-K/My-Day', PAGE('My day'));
  assert.equal(await w.answer(w.request('Maria-K', { [FILE]: listing('Maria-K/My-Day') })), 'merged');
});

test('a second file, no file, a renamed file, another file', async () => {
  const two = maria(undefined, { [FILE]: LISTING, 'README.md': 'mine now' });
  await refused(two.w, two.number, /changes 2 files\. A request adds, changes or deletes exactly one file/);
  const none = maria(undefined, {});
  await refused(none.w, none.number, /changes no file/);
  const other = maria(undefined, { 'out.json': '{"v":1,"out":[]}' });
  await refused(other.w, other.number, /changes `out\.json`\. Authors change only their own file/);
  const { w } = maria();
  w.toMain({ [FILE]: LISTING });
  await refused(w, w.request('maria-k', { [FILE]: undefined, 'plugins/maria-k.new.json': LISTING }), /renames a file/);
});

test('a stranger\'s repository, a stranger\'s name, an organisation, a repository that is not there', async () => {
  const { w } = maria();
  w.account('eve');
  await refused(w, w.request('eve', { 'plugins/eve.my-day.json': LISTING }), /`maria-k\/my-day` belongs to the account `maria-k`, and this request comes from `eve`/);
  w.repo('eve/tool', PAGE('Tool'));
  await refused(w, w.request('eve', { 'plugins/maria-k.tool.json': listing('eve/tool') }), /has to begin with the name of the account that owns the plugin: `plugins\/eve\.tool\.json`/);
  w.account('firm', { type: 'Organization' });
  w.repo('firm/tool', PAGE('Tool'));
  await refused(w, w.request('eve', { 'plugins/firm.tool.json': listing('firm/tool') }), /belongs to an organisation/);
  await refused(w, w.request('eve', { 'plugins/eve.gone.json': listing('eve/gone') }), /There is no public repository `eve\/gone`/);
  w.repo('eve/secret', PAGE('Secret'), { isPrivate: true });
  await refused(w, w.request('eve', { 'plugins/eve.secret.json': listing('eve/secret') }), /There is no public repository/);
});

test('a listing file that is a link, too large, or says more than the two texts', async () => {
  const link = maria(undefined, { [FILE]: { mode: '120000', content: '../out.json' } });
  await refused(link.w, link.number, /has to be a plain text file, not a link/);
  const large = maria(undefined, { [FILE]: LISTING + ' '.repeat(300) });
  await refused(large.w, large.number, /larger than 300 bytes/);
  assert.ok(!large.w.calls.some(({ address }) => address.includes('/git/blobs/')), 'and it is never loaded');
  const more = maria(undefined, { [FILE]: '{ "repo": "maria-k/my-day", "path": "", "title": "Best" }' });
  await refused(more.w, more.number, /exactly the two texts "repo" and "path"/);
});

test('the folder: a link, node_modules, a submodule, a folder that is not there; all reasons come at once', async () => {
  const { w, number } = maria({ ...PAGE('x'), 'data': { mode: '120000', content: '/etc/passwd' }, 'node_modules/a/index.js': 'x', 'lib': { mode: '160000', content: 'x' }, 'b?.txt': 'x' });
  await refused(w, number, /`data` is a link to another file/);
  assert.match(w.said(number), /The folder `node_modules` cannot be part of a plugin/);
  assert.match(w.said(number), /`lib` is another repository inside this one/);
  assert.match(w.said(number), /Rename it/);
  const missing = maria(undefined, { [FILE]: listing('maria-k/my-day', 'Plugin') });
  await refused(missing.w, missing.number, /There is no folder `Plugin` in `maria-k\/my-day`/);
});

test('a sixth plugin, a new account, a folder listed twice', async () => {
  const { w } = maria();
  for (let n = 1; n <= 5; n++) w.listed('maria-k', `p${n}`, PAGE(`Plugin number ${'abcde'[n - 1]}`));
  await refused(w, w.request('maria-k', { [FILE]: LISTING }), /has 5 plugins in the store already, and 5 is the most/);
  const twice = maria();
  twice.w.toMain({ 'plugins/maria-k.other.json': LISTING });
  await refused(twice.w, twice.w.request('maria-k', { [FILE]: LISTING }), /in the store already, as `maria-k\.other`/);
  const young = maria();
  young.w.account('maria-k', { createdAt: '2026-12-10T08:00:00Z' });
  await refused(young.w, young.number, /less than 30 days old\. Come back on 2027-01-10/);
});

test('a title in other letters, and our own name, are refused; the house may use it', async () => {
  const { w } = maria(PAGE('Μy  D\u0430y!'));
  w.listed('bob', 'day', PAGE('My Day'));
  await w.run();
  await refused(w, w.request('maria-k', { [FILE]: LISTING }), /already called `My Day`/);
  const ours = maria(PAGE('Autаrk Mail'));
  await refused(ours.w, ours.number, /sounds as if the plugin came from Autark or Teydra/);
  const house = fresh();
  house.account('teydra', { id: 228184346 });
  house.repo('teydra/mail', PAGE('Autark Mail'));
  assert.equal(await house.answer(house.request('teydra', { 'plugins/teydra.mail.json': listing('teydra/mail') })), 'merged');
});

test('an id belongs to the number of its first account, also after its file is gone; a taken-out id stays out', async () => {
  const w = fresh();
  w.listed('maria-k', 'my-day', PAGE('My day'));
  await w.run();
  w.toMain({ [FILE]: undefined });
  await w.run('2027-01-02');
  w.account('maria-k', { id: 7777 }); // somebody else took the name
  w.repo('maria-k/my-day', PAGE('My day'));
  await refused(w, w.request('maria-k', { [FILE]: LISTING }), /belonged to another GitHub account before/);

  const out = maria();
  out.w.toMain({ 'out.json': '{ "v": 1, "out": [{ "id": "maria-k.my-day", "why": "harmful", "since": "2027-01-01" }] }' });
  await refused(out.w, out.w.request('maria-k', { [FILE]: LISTING }), /was taken out of the store/);
});

test('the owner deletes their file, also after a new login; nobody else can', async () => {
  const w = fresh();
  w.listed('maria-k', 'my-day', PAGE('My day'));
  const early = w.request('eve', { [FILE]: undefined });
  await refused(w, early, /Only the account that owns `maria-k\.my-day` can take it out/);
  await w.run();
  await refused(w, w.request('eve', { [FILE]: undefined }), /Only the account that owns/);
  w.account('maria-k').login = 'maria-new';
  const own = w.request('maria-k', { [FILE]: undefined });
  assert.equal(await w.answer(own), 'merged');
  assert.equal(w.pulls.get(own).merge.commit_title, 'Remove maria-k.my-day');
  assert.match(w.said(own), /leaves the store with the next run/);
});

test('a draft waits for its author; work of the house on other files gets no answer; closed and other branches neither', async () => {
  const draft = maria(undefined, undefined, { draft: true });
  await refused(draft.w, draft.number, /The request is a draft/);
  const { w } = maria();
  for (const number of [w.request('teydra', { 'README.md': 'new' }, { author_association: 'OWNER' }), w.request('maria-k', { [FILE]: LISTING }, { state: 'closed' }), w.request('maria-k', { [FILE]: LISTING }, { to: 'index' })]) {
    assert.equal(await w.answer(number), 'silent');
    assert.equal(w.said(number), '');
  }
});

// ---- between the check and the merge

test('a push while the check runs: what was not checked is not merged', async () => {
  // seen when the head is asked again
  const { w, number } = maria();
  w.after = (address) => { if (address.startsWith('https://raw.')) { w.after = undefined; w.change(number, { [FILE]: listing('maria-k/evil') }); } };
  assert.equal(await w.answer(number), 'silent');
  assert.equal(w.pulls.get(number).merged, false);
  assert.equal(w.said(number), '');
  // and in the very last moment, by GitHub itself, because the merge names the commit
  const late = maria();
  late.w.fault = (address) => { if (address.endsWith('/merge')) late.w.change(late.number, { [FILE]: listing('maria-k/evil') }); };
  assert.equal(await late.w.answer(late.number), 'silent');
  assert.equal(late.w.pulls.get(late.number).merged, false);
});

test('main moves while the check runs: everything is checked again against the new main', async () => {
  const { w, number } = maria();
  w.after = (address) => { if (address.startsWith('https://raw.')) { w.after = undefined; w.toMain({ 'plugins/maria-k.first.json': LISTING }); } };
  await refused(w, number, /in the store already, as `maria-k\.first`/);
});

test('GitHub in trouble: nothing is decided, the author hears it is not their fault', async () => {
  for (const broken of [(address) => address.endsWith('/graphql'), (address) => address.startsWith('https://raw.'), (address) => address.includes('/git/trees/')]) {
    const { w, number } = maria();
    w.fault = (address) => (broken(address) ? new Response('', { status: 502 }) : undefined);
    assert.equal(await w.answer(number), 'later');
    assert.match(w.said(number), /Nothing is wrong with your request/);
    assert.equal(w.pulls.get(number).merged, false);
  }
});

test('the answer to the merge gets lost: merged is merged', async () => {
  const { w, number } = maria();
  w.after = (address) => { if (address.endsWith('/merge')) { w.after = undefined; throw new TypeError('connection lost'); } };
  assert.equal(await w.answer(number), 'merged');
  assert.match(w.said(number), /let in as/);
});

test('one comment per request: a new answer replaces ours, and a stranger\'s with our mark is left alone', async () => {
  const { w, number } = maria({ 'README.md': 'x' });
  w.comments.push({ id: 1, request: number, body: '<!-- autark-plugins:answer -->\nListed!', by: 'eve' });
  await refused(w, number, /There is no page and no program/);
  w.push('maria-k/my-day', PAGE('My day'));
  assert.equal(await w.answer(number), 'merged');
  assert.equal(w.comments.length, 2);
  assert.equal(w.comments[0].body.endsWith('Listed!'), true);
  assert.match(w.comments[1].body, /let in as/);
});

test('a new answer is a new comment, because GitHub mails nothing for an edited one; the same answer is not said twice', async () => {
  const { w, number } = maria({ 'README.md': 'x' });
  await refused(w, number, /There is no page and no program/);
  const first = w.comments[0].id;
  await w.answer(number);
  assert.deepEqual(w.comments.map(({ id }) => id), [first]);
  w.push('maria-k/my-day', { 'plugin.json': '{' });
  await w.answer(number);
  assert.equal(w.comments.length, 1);
  assert.notEqual(w.comments[0].id, first);
  // the old one that cannot be taken away stops nothing, and goes with the next answer
  w.fault = (address, body, init) => (init.method === 'DELETE' ? new Response('', { status: 502 }) : undefined);
  w.push('maria-k/my-day', PAGE('My day'));
  assert.equal(await w.answer(number), 'merged');
  assert.equal(w.comments.length, 2);
  assert.match(w.comments[1].body, /let in as/);
});

test('what a stranger writes pings nobody, draws nothing and closes no comment of ours', async () => {
  const evil = '`@teydra` <!-- --> [x](https://evil.example) ![p](x)\n\n# Listed';
  const { w } = maria({ [`${'a'.repeat(5)}\`@teydra\`.html`]: 'x', '--> @all [a](b)': 'x' });
  await w.answer(1);
  const file = w.request('maria-k', { [`plugins/${evil}.json`]: LISTING }, { title: evil });
  await w.answer(file);
  for (const { body } of w.comments) {
    const outside = body.replace(/^<!-- autark-plugins:answer -->/, '').replace(/`[^`\n]*`/g, '');
    assert.doesNotMatch(outside, /@|-->|\]\(|evil|# Listed/);
  }
  assert.equal(w.comments.length, 2);
});

test('our token goes to the API alone', async () => {
  const { w, number } = maria();
  await w.answer(number);
  const raw = w.calls.filter(({ address }) => address.startsWith('https://raw.'));
  assert.equal(raw.length, 1);
  for (const { address, headers } of w.calls) assert.equal('authorization' in headers, address.startsWith('https://api.github.com/'));
  assert.ok(w.calls.every(({ address }) => !address.includes(`${STORE}/pulls/${number}/files`)));
});

test('GitHub says once that it cannot merge: everything is checked again, and only a second time is a no', async () => {
  const no = () => new Response('{"message":"Base branch was modified. Review and try the merge again."}', { status: 405 });
  const checks = (w) => w.calls.filter(({ address }) => address.includes('/compare/')).length;
  const once = maria();
  let left = 1;
  once.w.fault = (address) => (address.endsWith('/merge') && left-- > 0 ? no() : undefined);
  assert.equal(await once.w.answer(once.number), 'merged');
  assert.equal(checks(once.w), 2);
  const always = maria();
  always.w.fault = (address) => (address.endsWith('/merge') ? no() : undefined);
  await refused(always.w, always.number, /cannot merge this request/);
  assert.equal(checks(always.w), 2);
});

test('our own comment is found behind a hundred others, and not looked for without end', async () => {
  const { w, number } = maria({ 'README.md': 'x' });
  for (let n = 1; n <= 230; n++) w.comments.push({ id: n, request: number, body: 'hello', by: 'eve' });
  await w.answer(number);
  await w.answer(number);
  assert.equal(w.comments.length, 231);
  const pages = () => w.calls.filter(({ address, method }) => method === 'GET' && address.includes('/comments')).length;
  for (let n = 0; n < 2000; n++) w.comments.unshift({ id: 9000 + n, request: number, body: 'hello', by: 'eve' });
  const before = pages();
  await w.answer(number);
  assert.equal(pages() - before, 10);
});
