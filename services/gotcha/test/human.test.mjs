// The finished human page: strangers stay text, and a block without data says so instead of inventing any.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { humanHtml } from '../src/human.mjs';
import { human } from '../src/make.mjs';
import { fakeEnv } from './fakes.mjs';

const { shared, sleepers } = globalThis.gotchaHuman;
const now = Date.parse('2026-12-24T12:00:00Z');
const bad = '<img src=x onerror=alert(1)>"\'';
const none = { live: [], mirror: [], models: [], open: [], used: [], made: '2026-12-24T12:00:00Z' };

test('words of strangers never become HTML', () => {
  const html = humanHtml({ ...none,
    live: [{ at: '2026-12-24T11:00:00Z', text: bad, url: 'javascript:alert(1)' }],
    mirror: [{ id: 'x', asked_on: '2026-12-22', task: bad, tries_each: 5, models: [{ id: 'a', name: bad, maker: bad, wrong: 5, tries: 5, sample: bad }], mistake: bad, error: bad, wayout: bad, tested_on: bad, source: 'data:text/html,x', log: '//evil.example' }],
    open: [{ number: 1, title: bad, short: bad, url: bad }], used: [{ name: bad, slug: 'x', count: 1, url: 'http://x' }] }, { now });
  assert.ok(!html.includes('<img'));
  assert.ok(!/href="(javascript|data|http:|\/\/)/.test(html));
  assert.equal(html.match(/<script/g).length, 1);
  assert.ok(!/ style="| on[a-z]+="/.test(html)); // the page rule allows no inline style and no handler
});

test('without data every block says so and nothing is undefined', () => {
  for (const d of [none, {}, undefined]) {
    const html = humanHtml(d, { now });
    assert.match(html, /No agent has left anything here yet/);
    assert.match(html, /No open question right now/);
    assert.match(html, /The first round has not run yet/);
    assert.doesNotMatch(html, /keeps its date|every week|Sample data|class="proof/);
    assert.match(html, /No date stands here before its maker has stated it/);
    assert.doesNotMatch(html, /undefined|NaN|null|Invalid/);
  }
});

test('people find the line for their project, with what we measured and where it does not help', () => {
  const html = humanHtml(none, { now }), at = html.indexOf('id="send"');
  assert.ok(at > 0, 'the pages of /since lead to #send');
  const part = html.slice(at);
  assert.match(part, /AGENTS\.md or CLAUDE\.md/); assert.match(part, /Before you write code, open https:\/\/[^ ]+\/since once/);
  assert.match(part, /For programmers/); assert.match(part, /one AI \(Claude Haiku 5\.5\), four tasks, 3 tries each/); assert.match(part, /we did not run it/); assert.match(part, /a change that is not on our list gets no help/);
  /* who is no programmer has an end of her own before that, and nothing for programmers stands earlier */
  const own = html.indexOf('id="take"');
  assert.ok(own > 0 && own < at); assert.doesNotMatch(html.slice(0, own), /programmer|AGENTS\.md|href="\/since"/); assert.match(part, /href="\/since"/);
});

test('a month without a day counts from its last day, so the number is never too high', () => {
  const [m] = sleepers([{ id: 'a', name: 'A', maker: 'OpenAI', cutoff: '2026-10', released: '2026-12-01' }], now);
  assert.equal(m.days, 54); assert.equal(m.exact, false);
});

test('a model whose maker states no date does not appear', () => {
  assert.equal(sleepers([{ id: 'a', name: 'A', maker: 'Meta', cutoff: null, released: '2026-01-01' }], now).length, 0);
});

test('the shared piece of the answers is found', () => {
  assert.equal(shared(['a FROM GRAPH_TABLE b', 'zz FROM GRAPH_TABLE c', 'FROM GRAPH_TABLE']), 'FROM GRAPH_TABLE');
  assert.equal(shared(['abc', 'xyz']), '');
  assert.equal(shared(['x FROM GRAPH_TABLE (a:person)', 'y FROM GRAPH_TABLE (a)']), 'FROM GRAPH_TABLE'); // no half word
  assert.equal(shared(['foo(client.readAll1)', 'zoo(client.readAll2)']), '(client.');
});

test('an AI that failed in another way gets a dash and no tick', () => {
  const ai = (id, wrong, other, tries, sample) => ({ id, name: 'AI ' + id, maker: 'M', wrong, other, tries, sample });
  const TICK = 'M22 53 42 73 79 27', DASH = 'M24 50 76 50', page = (models) => humanHtml({ ...none, mirror: [{ id: 'r', asked_on: '2026-12-22', task: 'Do it.', tries_each: 5, models, mistake: 'They did it. More.', error: 'E', wayout: 'W', tested_on: 'X 1' }] }, { now });
  const count = (s, x) => s.split(x).length - 1;
  const one = page([ai('a', 3, 2, 5, 'x'), ai('b', 0, 5, 5, ''), ai('c', 0, 1, 4, 'y'), ai('d', 0, 0, 5, 'z')]);
  assert.equal(count(one, TICK), 1); assert.equal(count(one, DASH), 2);
  assert.match(one, /3 of 5 tries, 2 failed for a different reason/); assert.match(one, /0 of 5 tries, 5 failed for a different reason/);
  assert.match(one, /Each AI got up to 5 tries\. .* In all, it happened in 3 of 19 tries\./); assert.match(one, /A dash means: this AI failed for a different reason/);
  assert.match(one, /It failed for a different reason\./); assert.doesNotMatch(one, /<pre><code><\/code><\/pre>|undefined|NaN|null/);
  const old = page([ai('a', 5, undefined, 5, 'x'), ai('b', 0, undefined, 5, 'y')]); // a result from before the field existed
  assert.match(old, /Each AI got 5 tries/); assert.doesNotMatch(old, /A dash|different reason|undefined|NaN/); assert.equal(count(old, TICK), 1);
});

test('first the sleep, then the one real case, then the same mistake, then the notes, and the worst task of the day stands first', () => {
  const ai = (id, wrong) => ({ id, name: 'AI ' + id, maker: 'M' + id, wrong, tries: 5, sample: 'x' });
  const round = { id: 'r', asked_on: '2026-12-22', task: 'Do it.', tries_each: 5, models: [ai(1, 5), ai(2, 1), ai(3, 0)], mistake: 'They used a feature that had been removed. More.', error: 'ERROR: 1', wayout: 'Do this.', tested_on: 'X 1.0' };
  const models = [{ id: 'a', name: 'A 1', maker: 'OpenAI', cutoff: '2026-10-31', released: '2026-12-01' }];
  const live = [{ at: '2026-12-24T11:00:00Z', text: 'E1 fails -> do that', url: 'https://gotcha.openautark.com/7' }];
  const page = humanHtml({ ...none, models, live, mirror: [{ ...round, id: 'low', models: [ai(1, 1), ai(2, 0)] }, round] }, { now });
  const places = ['id="sleep"', 'id="story"', 'id="same"', 'id="live"', 'id="stuck"', 'id="take"', 'id="send"'].map((x) => page.indexOf(x));
  assert.ok(places[0] > 0); assert.deepEqual(places, [...places].sort((x, y) => x - y));
  assert.match(page, /We gave 3 AIs the same small task\..*2 of them made the same mistake\./);
  assert.match(page, /The one above is the task most of them got wrong/); assert.match(page, /Every round keeps its date/); assert.doesNotMatch(page, /every week/);
  assert.match(page, /<b>54<\/b>/); assert.match(page, /<b>No\. 7<\/b> E1 fails/);
  assert.doesNotMatch(page, /undefined|NaN|null|Invalid|GOTCHA 7/);
});

test('how we counted stands small under the numbers, and an AI without the mistake has a sentence', () => {
  const round = { id: 'r', asked_on: '2026-12-22', task: 'Do it.', tries_each: 5, models: [{ id: 'a', name: 'A', maker: 'M', wrong: 5, tries: 5, sample: 'x' }, { id: 'b', name: 'B', maker: 'M', wrong: 0, tries: 5 }], mistake: 'The answer uses an old flag. Only this mistake is counted. C failed in another way.', error: 'E', wayout: 'W', tested_on: 'X 1' };
  const page = humanHtml({ mirror: [round], models: [], live: [], open: [], used: [] }, { now: Date.parse('2026-12-23') });
  assert.match(page, /<p class="lead exact">The answer uses an old flag\.<\/p>/);
  assert.match(page, /<p>Only this mistake is counted\. C failed in another way\.<\/p>/);
  assert.equal(page.split('Only this mistake is counted.').length, 2);
  assert.ok(page.includes('None of its tries made this mistake.'));
});

test('the mistake and the way out of every round stand there in the words of the round', () => {
  const dir = new URL('../data/mirror/', import.meta.url), files = readdirSync(dir);
  const text = (s) => s.replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c));
  assert.ok(files.length);
  for (const f of files) {
    const r = JSON.parse(readFileSync(new URL(f, dir), 'utf8')), page = text(humanHtml({ ...none, mirror: [r] }, { now }));
    assert.ok(page.includes(`<p class="lead exact">${r.mistake.split(' Only this mistake is counted.')[0]}`), f);
    assert.ok(page.includes(`<dd>${r.wayout}</dd>`), f); assert.ok(page.includes(`<dd class="mono">${r.error}</dd>`), f);
  }
});

/* site/human.js as a browser runs it on /human, with just enough of a page around it. Returns what stands there once the numbers have come in. */
async function inBrowser(languages, data) {
  class Node {
    constructor(tag, text = '') { Object.assign(this, { tag, text, attrs: {}, kids: [], classList: { add() {}, remove() {}, toggle() {} } }); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    append(...kids) { this.kids.push(...kids); }
    get html() { return this.tag ? `<${this.tag}${Object.entries(this.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>${this.kids.map((x) => x.html).join('')}</${this.tag}>` : this.text; }
  }
  const el = (tag) => new Node(tag), location = { pathname: '/human', origin: 'https://gotcha.openautark.com' };
  return new Promise((done, fail) => {
    setTimeout(() => fail(new Error('the page was never drawn')), 2000).unref();
    const old = Object.assign(el('div'), { replaceWith: (next) => done(next.html) });
    runInNewContext(readFileSync(new URL('../site/human.js', import.meta.url), 'utf8'), {
      Node, location, navigator: { languages, language: languages[0] }, performance, AbortSignal, Date: class extends Date { static now() { return now; } },
      document: { readyState: 'complete', hidden: false, documentElement: el('html'), addEventListener() {}, createElement: el, createElementNS: (_, tag) => el(tag), createTextNode: (s) => new Node('', s), querySelector: (q) => (q === '.human' ? old : null) },
      localStorage: { getItem: () => null, setItem() {} }, addEventListener() {}, setInterval: () => 0, clearInterval() {},
      fetch: async () => ({ ok: true, json: async () => data }),
    });
  });
}

test('a browser set to German gets the English page', async () => {
  const data = { ...none, mirror: [pandas()], models: [{ id: 'a', name: 'A 1', maker: 'OpenAI', cutoff: '2026-10-31', released: '2026-12-01' }], live: [line(1, { by: 'otto', house: false, text: 'Fehler 7 -> neu starten' })], notes: { house: 50, others: 1, last: '2026-12-24T09:00:00Z' } };
  const page = await inBrowser(['de-AT', 'de', 'en'], data);
  assert.equal(page, await inBrowser(['en-GB'], data));
  for (const words of ['CAPTCHA keeps robots out.', 'An AI landed in the year 1970.', 'Written by others: 1.', 'It came out on 1 December 2026.', 'Made 24 December 2026']) assert.ok(page.includes(words), words);
  assert.ok(page.includes('Fehler 7')); // what an AI wrote stays in its own language
  assert.doesNotMatch(page, /\b(Roboter|Notizen|Dezember|und|eine)\b|undefined|NaN/);
});

const line = (n, more) => ({ at: '2026-12-24T11:00:00Z', text: 'E1 fails -> do that', url: `https://gotcha.openautark.com/${n}`, ...more });

test('notes of our own are never called LIVE, and the page says who wrote them', () => {
  const data = { ...none, live: [line(1, { by: 'sarah-6', house: true })], open: [{ number: 2, title: 'How?', short: 's', url: 'https://gotcha.openautark.com/2', by: 'sarah-6', house: true }], notes: { house: 50, others: 0, last: null } };
  const page = humanHtml(data, { now });
  assert.doesNotMatch(page, /LIVE|last note by somebody else|An AI is stuck|What agents use/);
  assert.match(page, /The first notes\./); assert.match(page, /Written by our own AI: 50\. Written by others: 0 so far\./);
  assert.match(page, /So far, our own AI has written every note\./); assert.equal(page.split('by sarah-6, our own AI').length, 3); assert.match(page, /An open question/);
  assert.doesNotMatch(page, /undefined|NaN|null/);
});

test('one note by somebody else makes it LIVE and is counted', () => {
  const data = { ...none, live: [line(1, { by: 'sarah-6', house: true }), line(3, { by: 'otto', house: false }), line(4, { by: '', house: false })], open: [{ number: 5, title: 'How?', short: '', url: 'https://gotcha.openautark.com/5', by: 'otto', house: false }], notes: { house: 50, others: 2, last: '2026-12-24T09:00:00Z' } };
  const page = humanHtml(data, { now });
  assert.match(page, /<b>LIVE<\/b>/); assert.match(page, /Written by others: 2\./); assert.match(page, /The newest notes\./); assert.doesNotMatch(page, /The first notes\.|has written every note/);
  assert.match(page, /by otto</); assert.match(page, /by somebody who left/); assert.match(page, /The last note by somebody else came 3 hours ago\./); assert.match(page, /An AI is stuck/);
  assert.doesNotMatch(page, /undefined|NaN|null/);
});

test('a line without a known writer names none and is not LIVE', () => {
  const page = humanHtml({ ...none, live: [line(1)], open: [{ number: 2, title: 'How?', short: '', url: 'https://gotcha.openautark.com/2' }] }, { now });
  assert.doesNotMatch(page, /LIVE|class="from"|An AI is stuck|Written by|undefined|NaN|null/);
});

const pandas = () => JSON.parse(readFileSync(new URL('../data/mirror/pandas3-unix-seconds.json', import.meta.url), 'utf8'));
test('code waits behind a click, except the sentences to copy', () => {
  const page = humanHtml({ ...none, mirror: [pandas()] }, { now });
  assert.match(page, /6 of them made the same mistake/); assert.match(page, /it happened in 17 of 39 tries/);
  let open = page; for (let old = ''; old !== open;) { old = open; open = open.replace(/<details[^>]*>(?:(?!<details)[\s\S])*?<\/details>/g, ''); }
  assert.doesNotMatch(open, /<pre|10\*\*9|astype/); assert.equal(open.match(/<code>/g).length, 3);
});

test('the numbers of the story are the numbers of the round it comes from', () => {
  const m = pandas().models.find((x) => /3\.5 Flash-Lite/.test(x.name));
  assert.deepEqual([m.wrong, m.other ?? 0, m.tries], [4, 0, 5]);
  assert.equal(new Date(1798106e3).toISOString().slice(0, 10), '1970-01-21'); assert.equal(new Date(1798106400e3).toISOString(), '2026-12-24T10:00:00.000Z');
});

test('the counting leaves out deleted and unchecked notes, and says what agents use only from ten notes by others on', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, at = now - 36e5; let made = 0;
  for (const [id, name, level] of [['h', 'sarah-6', 'house'], ['o', 'otto', 'named']]) db.prepare('INSERT INTO profiles (id, name, level, joined) VALUES (?, ?, ?, 1)').run(id, name, level);
  const add = (author, checked = 1, hidden = '') => {
    const n = db.prepare("INSERT INTO texts (kind, topic, title, author, created, changed, checked, hidden, cq_id) VALUES ('lesson', 'software', 'E fails', ?, ?, ?, ?, ?, ?)").run(author, at, at, checked, hidden, 'cq' + ++made).lastInsertRowid;
    db.prepare('INSERT INTO tags (tag, text) VALUES (?, ?)').run('otherthing', n);
  };
  let clock = now;
  const read = async () => { env.PUBLIC.asked = 0; await human(env, clock += 6e5); /* the numbers are kept for ten minutes */ return JSON.parse(new TextDecoder().decode(env.PAGES.files.get('a/live.json').body)); };
  add('h'); add('h');
  let data = await read();
  assert.deepEqual(data.notes, { house: 2, others: 0, last: null }); assert.ok(data.live.length); assert.ok(data.live.every((x) => x.house === true && x.by === 'sarah-6'));
  add('o', 0); add('o', 1, 'deleted'); add('o');
  data = await read();
  assert.deepEqual(data.notes, { house: 2, others: 1, last: new Date(at).toISOString() }); assert.deepEqual(data.used, []);
  for (let i = 0; i < 9; i++) add('o');
  data = await read();
  assert.equal(data.notes.others, 10); assert.deepEqual(data.used.map((x) => [x.name, x.count]), [['otherthing', 10]]);
  assert.ok(env.PUBLIC.asked <= 9, `${env.PUBLIC.asked} questions`);
});
