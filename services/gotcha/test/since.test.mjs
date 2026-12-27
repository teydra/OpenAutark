// SINCE: the arithmetic of the job, what an address means, and the finished pages. Small made-up fixtures, no network.
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { BASE } from '../src/config.mjs';
import { toMarkdown } from '../src/page.mjs';
import { ASKED, CHANGES } from '../src/changes.mjs';
import { readSinceAddress, sheetText, sinceFiles, sincePage } from '../src/since.mjs';
import { changesFor, measuredFor } from '../src/since-own.mjs';
import { publishSince, sinceSpec } from '../src/since-page.mjs';
import { importMirror } from '../src/make.mjs';
import { fakeEnv } from './fakes.mjs';
import {
  monthEnd, monthsBack, compare, isStable, packageVersions, productLines, change, endings, buildMonth, buildThing, pickModels,
  anthropicCutoffs, openaiCutoff, googleCutoff, anthropicEnds, openaiEnds,
} from '../jobs/since-build.mjs';

const TODAY = '2026-12-24', END = '2026-06-30';
const line = (cycle, date, ended = null, more = {}) => ({ cycle, date, ended, over: Boolean(ended), latest: `${cycle}.1`, latestDate: date, lts: null, ...more });

test('a month counts from its last day, the list of months goes back over the year', () => {
  assert.equal(monthEnd('2026-06'), '2026-06-30');
  assert.equal(monthEnd('2024-02'), '2024-02-29');
  assert.equal(monthEnd('2026-12'), '2026-12-31');
  assert.deepEqual(monthsBack('2026-02-28', 3), ['2026-02', '2026-01', '2025-12']);
});

test('versions compare as numbers, unfinished ones are left out', () => {
  assert.ok(compare('3.10', '3.9') > 0);
  assert.equal(compare('v1.2', '1.2.0'), 0);
  assert.ok(isStable('7.1.2') && isStable('2.0.post1'));
  for (const v of ['7.0.0-beta.1', '3.0.0rc1', '16.0.0-canary.3']) assert.ok(!isStable(v), v);
});

test('deps.dev: nothing above the version people get today, lowest first', () => {
  const v = (version, publishedAt, isDefault) => ({ versionKey: { version }, publishedAt, isDefault });
  const got = packageVersions({ versions: [v('99.0.0', '2026-01-01T00:00:00Z'), v('2.0.0', '2026-08-01T00:00:00Z', true), v('2.1.0-rc.1', '2026-09-01T00:00:00Z'), v('1.9.0', '2026-05-01T00:00:00Z'), v('1.8.0')] });
  assert.deepEqual(got, [{ v: '1.9.0', date: '2026-05-01' }, { v: '2.0.0', date: '2026-08-01' }]);
});

test('endoflife.date: a line that is not out yet is no line', () => {
  const got = productLines({ releases: [{ name: '4', releaseDate: '2027-01-01' }, { name: '3', releaseDate: '2026-07-01', isEol: false, latest: { name: '3.2', date: '2026-12-01' } }, { name: '2', releaseDate: '2024-01-01', isEol: true, eolFrom: '2026-08-01' }] }, TODAY);
  assert.deepEqual(got.map((l) => [l.cycle, l.latest, l.over, l.ended]), [['3', '3.2', false, null], ['2', '2', true, '2026-08-01']]);
});

test('a package is news only with a new major version after the month', () => {
  const versions = [{ v: '6.0.3', date: '2026-04-16' }, { v: '7.0.2', date: '2026-07-08' }, { v: '7.1.2', date: '2026-12-17' }];
  assert.deepEqual(change({ versions }, END), { from: '6.0.3', to: '7.1.2', date: '2026-07-08', first: '7.0.2' });
  assert.deepEqual(change({ versions }, '2026-07-31'), { same: true, from: '7.0.2', to: '7.1.2' });
  assert.equal(change({ versions }, '2026-12-31'), null);
  assert.equal(change({ versions }, '2026-01-31'), null, 'it did not exist yet, so nobody can be wrong about it');
  assert.equal(change({ versions, after: 'old-name 1' }, '2026-01-31').from, 'old-name 1', 'unless it took the place of something');
});

test('an old line that gets a late fix does not become the newest', () => {
  const versions = [{ v: '1.0.0', date: '2026-01-01' }, { v: '1.0.9', date: '2026-12-01' }, { v: '2.0.0', date: '2026-03-01' }];
  assert.equal(change({ versions }, END), null);
});

test('a product with LTS lines changes when the new line becomes LTS, not when it comes out', () => {
  const lines = [line('26', '2026-04-22', null, { lts: '2026-10-28' }), line('24', '2025-05-06', null, { lts: '2025-10-28' })];
  assert.deepEqual(change({ lines, track: 'lts' }, END), { from: '24 LTS', to: '26 LTS', date: '2026-10-28', latest: '26.1' });
  assert.equal(change({ lines, track: 'lts' }, '2026-10-31'), null);
});

test('ended: "and older" is said only when nothing older is alive', () => {
  const lines = [line('26', '2026-04-22'), line('25', '2025-10-15', '2026-07-01'), line('24', '2025-05-06'), line('20', '2023-04-18', '2026-08-30'), line('18', '2022-04-19', '2025-04-30')];
  assert.deepEqual(endings(lines, END, TODAY), [{ cycle: '25', date: '2026-07-01', older: false }, { cycle: '20', date: '2026-08-30', older: true }]);
  assert.deepEqual(endings([line('27', '2026-07-21', '2026-10-20')], END, TODAY), [], 'a line that came after the month is nothing the reader relies on');
});

test('the month file keeps the order of the list and its limits', () => {
  const items = Array.from({ length: 160 }, (_, i) => ({ name: `Thing ${i}`, slug: `thing-${i}`, lines: [line('2', '2026-09-01'), line('1', '2025-01-01')], support: [line('2', '2026-09-01'), line('1', '2025-01-01', '2026-10-01')] }));
  const retired = [{ id: 'old', maker: 'M', date: '2026-10-01', released: '2025-01-01', use: 'new' }, { id: 'soon', maker: 'M', date: '2027-01-14', released: '2025-01-01' }, { id: 'far', maker: 'M', date: '2027-12-01', released: '2025-01-01' }, { id: 'unheard', maker: 'M', date: '2026-11-01', released: '2026-08-01' }];
  const file = buildMonth({ month: '2026-06', made: TODAY, today: TODAY, items, models: [], retired, sources: [] });
  assert.deepEqual([file.widely.length, file.ended.length], [150, 150]);
  assert.equal(file.widely[0].slug, 'thing-0');
  assert.deepEqual(file.retired, [{ id: 'old', maker: 'M', date: '2026-10-01', use: 'new' }]);
  assert.deepEqual(file.soon.map((m) => m.id), ['soon']);
});

test('new models: the newest of each family, and no old name whose date moved along', () => {
  const m = (id, name, date, maker = 'OpenAI') => ({ id, name, date, maker });
  const { first } = pickModels([m('gpt-6.3-astra', 'GPT-6.3 Astra', '2026-12-11'), m('gpt-6.2-astra', 'GPT-6.2 Astra', '2026-11-17'), m('gpt-6.2-sol', 'GPT-6.2 Sol', '2026-11-17'),
    m('deepseek-flash', 'DeepSeek V4.1 Flash 1214', '2026-12-14', 'DeepSeek'), m('deepseek-v4-flash', 'DeepSeek V4 Flash', '2026-12-14', 'DeepSeek')]);
  assert.deepEqual(first.map((x) => x.id), ['gpt-6.3-astra', 'gpt-6.2-sol', 'deepseek-flash']);
});

test('the makers\' own words about a cutoff', () => {
  assert.deepEqual(anthropicCutoffs('<p>Claude Opus 5.6 was trained on data up until October 2026.</p> <p>Claude Sonnet 5 was trained on data up until January 2026.</p>'), { 'Claude Opus 5.6': '2026-10', 'Claude Sonnet 5': '2026-01' });
  assert.equal(openaiCutoff('- May 18, 2026 knowledge cutoff'), '2026-05-18');
  assert.equal(googleCutoff('<p>The knowledge cutoff date for Gemini 3.8 Flash is March 2026.</p>'), '2026-03');
  for (const read of [openaiCutoff, googleCutoff]) assert.equal(read('nothing about it'), null);
});

test('the makers\' tables of ended models: "not sooner than" is no end', () => {
  const a = anthropicEnds(['| Model | State | Deprecated | Retired |', '| `claude-old-1` | Retired | May 1, 2026 | August 5, 2026 |', '| `claude-haiku-4-5` | Active | N/A | Not sooner than October 15, 2026 |', '| `claude-old-2` | Deprecated | May 1, 2026 | Not sooner than January 22, 2027 |',
    '| August 5, 2026 | `claude-old-1` | `claude-new-1` |'].join('\n'));
  assert.deepEqual([...a], [['claude-old-1', { date: '2026-08-05', use: 'claude-new-1' }]]);
  const o = openaiEnds('| Shutdown | Model | Use |\n|---|---|---|\n| **Oct 23, 2026** | `o4-mini-2025-04-16`, `o4-mini` | `gpt-5.6-terra` | Apr 22, 2026 |');
  assert.deepEqual(o.get('o4-mini'), { date: '2026-10-23', use: 'gpt-5.6-terra' });
});

// ---- addresses and pages ----

const months = monthsBack(TODAY, 36);
const model = (id, name, maker, cutoff, more = {}) => ({ id, name, maker, cutoff, source: 'https://example.org/models', released: '2026-01-01', ...more });
const index = {
  made: `${TODAY}T03:00:00.000Z`, months,
  models: [model('gpt-6.3-astra', 'GPT-6.3 Astra', 'OpenAI', '2026-05-18'), model('gpt-6.2-sol', 'GPT-6.2 Sol', 'OpenAI', '2026-04'), model('gpt-4o', 'GPT-4o', 'OpenAI', '2023-10-01'), model('gpt-4o-mini', 'GPT-4o mini', 'OpenAI', '2023-10-01'),
    model('claude-opus-5-6', 'Claude Opus 5.6', 'Anthropic', '2026-10'), model('claude-opus-4-6', 'Claude Opus 4.6', 'Anthropic', '2025-08', { elsewhere: '2025-05-31' }), model('claude-sonnet-5-6', 'Claude Sonnet 5.6', 'Anthropic', '2026-10'),
    model('gemini-3-flash-preview', 'Gemini 3 Flash', 'Google', '2025-01', { source: 'https://models.dev' }), model('gemini-2.5-pro', 'Gemini 2.5 Pro', 'Google', '2025-01')],
  unstated: [{ id: 'kimi-k3', name: 'Kimi K3', maker: 'Moonshot AI' }],
  things: [{ slug: 'python', name: 'Python', also: ['py'] }, { slug: 'next', name: 'Next.js', also: ['nextjs'] }, { slug: 'postgresql', name: 'PostgreSQL', also: ['postgres'] }, { slug: 'openai-python', name: 'openai (Python)', also: ['openai'] }, { slug: 'openai-js', name: 'openai (npm)', also: ['openai'] }],
};
const read = (rest) => readSinceAddress(rest, index);

test('a month in every form somebody may write', () => {
  for (const form of ['2026-06', '2026-6', '2026_06', '2026/06', '06/2026', 'june-2026', 'June 2026', '2026-june', 'jun%202026', '2026-06-15', '2026-06.md', '/2026-06/']) {
    assert.deepEqual([read(form).kind, read(form).month], ['month', '2026-06'], form);
  }
  assert.deepEqual([read('').kind, read('').month], ['start', '2025-12']);
  assert.deepEqual([read('2026').month, read('2026').note], ['2025-12', 'year']);
  assert.deepEqual([read('2019-01').month, read('2019-01').note], [months.at(-1), 'oldest']);
});

test('a model by the names agents call themselves', () => {
  const names = { 'gpt-6.3-astra': 'gpt-6.3-astra', 'GPT 6.3 Astra': 'gpt-6.3-astra', 'gpt%206.3%20astra': 'gpt-6.3-astra', 'claude opus 5.6': 'claude-opus-5-6', 'claude-opus-5-6': 'claude-opus-5-6', 'Claude Opus 5.6': 'claude-opus-5-6',
    'openai/gpt-6.3-astra': 'gpt-6.3-astra', 'gpt-4o-2024-08-06': 'gpt-4o', 'gemini-2.5-pro-preview-05-06': 'gemini-2.5-pro', 'gemini-3-flash': 'gemini-3-flash-preview' };
  for (const [name, id] of Object.entries(names)) assert.equal(read(name).model?.id, id, name);
  assert.equal(read('gpt-6.3-astra').month, '2026-05');
});

test('a name that fits none exactly never becomes a wrong model', () => {
  for (const name of ['claude', 'claude-sonnet-4-5', 'o3', 'gpt-9', 'llama', 'xyz', '<script>alert(1)</script>', '../../etc/passwd']) assert.equal(read(name).kind, 'ask', name);
  assert.equal(read('claude-sonnet-4-5').choices[0].id, 'claude-sonnet-5-6');
  assert.equal(read('kimi-k3').unstated.name, 'Kimi K3');
  assert.doesNotThrow(() => read('%E0%A4%A'));
});

test('things behind a month, each once', () => {
  const a = read('2026-06/postgres,nextjs,openai,Next.js,nonsense');
  assert.equal(a.kind, 'things');
  assert.deepEqual(a.things, ['postgresql', 'next', 'openai-python', 'openai-js']);
  assert.deepEqual(a.unknown, ['nonsense']);
  assert.equal(sinceFiles(a, index).things.length, 4);
});

const sources = [{ name: 'endoflife.date', licence: 'MIT', url: 'https://endoflife.date' }];
const fullMonth = {
  month: '2026-06', made: TODAY, sources,
  widely: Array.from({ length: 20 }, (_, i) => ({ name: `Some product number ${i}`, slug: `p${i}`, from: '10.20.30', to: '11.22.33', date: '2026-10-09', first: '11.0.0' })),
  ended: Array.from({ length: 15 }, (_, i) => ({ name: `Some product number ${i}`, slug: `p${i}`, cycle: '10', date: '2026-10-01', older: true })),
  retired: Array.from({ length: 24 }, (_, i) => ({ id: `old-model-${i}`, maker: 'OpenAI', date: `2026-10-${10 + (i % 15)}`, use: `new-model-${i}` })),
  soon: [{ id: 'gpt-4o', maker: 'OpenAI', date: '2027-01-14', use: 'gpt-6-luna' }],
  models: Array.from({ length: 10 }, (_, i) => ({ name: `Model ${i}`, maker: 'OpenAI', date: '2026-12-11', id: `model-${i}` })),
  more: [{ name: 'GLM-5.4', maker: 'Z.ai' }], same: Array.from({ length: 24 }, (_, i) => ({ name: `Library ${i}`, slug: `l${i}`, to: '4.3.2' })),
};
const texts = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, title: `Text ${i} `.padEnd(150, 'x'), line: `Text ${i} `.padEnd(150, 'x') + ` -> ${'way '.repeat(17)}`, short: 's', state: 'works', url: `${BASE}/${i + 1}` }));
const open = (rest, more = {}) => sincePage({ ...read(rest), index, monthData: fullMonth, thingData: [], texts: [], ...more });

/** Results of the mirror: ten tasks, each asked of three models; model-3 made no mistake. */
const results = Array.from({ length: 10 }, (_, i) => [1, 2, 3].map((m) => ({ id: `task-${i}`, model: `model-${m}`, name: `Model ${m}`, asked_on: '2026-12-24', tested_on: i ? 'PostgreSQL 19.0' : 'Node.js 26.15.1',
  mistake: `The answer uses the old way ${i}. ${'It was taken out. '.repeat(8)}Only this mistake is counted. And more for people.`, wayout: 'x = 1\ny = 2;\nz = 3', wrong: m === 3 ? 0 : m === 1 ? 5 : i % 3, tries: 5 }))).flat();

test('the finished page stays short, also when everything is full', () => {
  for (const rest of ['', '2026-06', '2023-12', 'gpt-6.3-astra', 'claude-opus-4-6', 'xyz', 'claude', '2026-06/python,next']) {
    for (const measured of [undefined, measuredFor(results, ['model-1'])]) {
      const text = toMarkdown(open(rest, { texts, measured, changes: changesFor() }));
      assert.ok(text.length < 7900, `${rest}: ${text.length}`);
      assert.match(text, /What you would get wrong today|Measured on/, rest);
    }
  }
  for (const rest of ['months', 'models', 'things']) assert.ok(toMarkdown(open(rest, { texts, changes: changesFor() })).length < 6000, rest);
});

test('the line for a project is offered to the person, and no agent is told to change a file', () => {
  for (const rest of ['', '2026-06', 'gpt-6.3-astra']) {
    const text = toMarkdown(open(rest, { texts, changes: changesFor() }));
    assert.equal(text.split('/human#send').length, 2, rest);
    assert.match(text, /change no file for it unless they ask you to/, rest);
    assert.equal(text.split('You wrote it the old way first? Tell the next agent').length, 2, rest);
    assert.doesNotMatch(text, /Before you write code/, 'the line itself stands on the human page only');
  }
});

test('our own texts stand first and only in lines marked as somebody\'s words', () => {
  const { lines } = open('2026-06', { texts: texts.slice(0, 2) });
  assert.equal(lines.find((l) => l.h2).h2, 'What you would get wrong today');
  assert.deepEqual(lines.filter((l) => l.u).map((l) => l.text), texts.slice(0, 2).map((t) => t.line), 'the way out stands behind the error');
  assert.ok(!lines.some((l) => (l.p ?? l.li ?? '').includes(texts[0].title)));
});

test('what gets no line of its own is named all the same, or at least counted', () => {
  for (const rest of ['', '2026-06', 'gpt-6.3-astra']) {
    const text = toMarkdown(open(rest, { changes: changesFor() }));
    for (const m of fullMonth.retired) assert.match(text, new RegExp(`\\b${m.id}\\b`), `${rest}: ${m.id}`);
    for (const m of fullMonth.models) assert.ok(text.includes(m.name), `${rest}: ${m.name}`);
    for (const [part, all] of [['A newer line since then too', 20], ['Neither are', 15]]) {
      const line = text.split('\n').find((l) => l.startsWith(`${part}: `)), more = +(line.match(/and (\d+) more\.$/)?.[1] ?? 0);
      const own = text.split('\n').filter((l) => l.startsWith('- Some product number') && l.includes(all === 20 ? ' today, ' : '(since ')).length;
      assert.equal(own + line.split(', ').length - (more ? 1 : 0) + more, all, `${rest}: ${line}`);
    }
  }
  const cut = toMarkdown(open('xyz', { changes: changesFor() }));
  assert.equal(cut.split('\n').filter((l) => / of \d+ wrong\): |^- .*\(20\d\d-\d\d\): /.test(l)).length + +cut.match(/(\d+) more of these lines/)[1], CHANGES.length);
});

test('no change line names a model that has ended or soon will', () => {
  const { retired, soon } = json('data/since/2024-01.json'), year = json('data/since/2025-12.json');
  const ids = new Set([...retired, ...soon, ...year.retired, ...year.soon].map((m) => m.id));
  assert.ok(ids.size > 20);
  for (const c of CHANGES) for (const word of c.line.split(/[^\w.-]+/)) assert.ok(!ids.has(word), `${c.id}: ${word}`);
});

test('titles somebody would search for, every address in full', () => {
  assert.equal(open('2026-06').title, 'What changed since June 2026: versions, end of support, new AI models');
  assert.equal(open('claude opus 5.6').title, 'Claude Opus 5.6: knowledge cutoff and what it does not know yet');
  assert.equal(open('claude opus 5.6').path, '/since/claude-opus-5-6');
  for (const rest of ['', '2026-06', 'gpt-6.3-astra', 'months', 'models', 'xyz']) for (const l of open(rest).lines) if (l.go !== undefined) assert.ok(l.url.startsWith(`${BASE}/`), l.url);
});

test('a cutoff names who said it, and who says otherwise', () => {
  const text = (rest) => toMarkdown(open(rest));
  assert.match(text('gpt-6.3-astra'), /Stated cutoff: 18 May 2026\. OpenAI says so: https:\/\/example\.org\/models/);
  assert.match(text('gemini-3-flash'), /we found no statement of the maker: https:\/\/models\.dev/);
  assert.match(text('claude-opus-4-6'), /Stated differently at https:\/\/models\.dev: 2025-05-31/);
  assert.match(text('kimi-k3'), /we found no stated cutoff/);
});

test('a month that is not over yet says so and points back', () => {
  for (const [rest, monthData] of [['2026-12', { ...fullMonth, widely: [], ended: [], models: [], retired: [] }], ['2031-01', null]]) {
    const page = open(rest, { monthData }), text = toMarkdown(page);
    assert.equal(page.index, false);
    assert.match(text, /is not over yet \(today is 2026-12-24\)/);
    assert.ok(!text.includes('Counted from'), rest);
    assert.ok(text.includes(`${BASE}/since/2026-09`));
  }
});

test('the page of chosen things: then, today, what ended; what a stranger typed is not repeated', () => {
  const months3 = ['2026-12', '2026-06', '2026-05'];
  const python = buildThing({ name: 'Python', slug: 'python', source: 'https://endoflife.date/python', lines: [line('3.15', '2026-10-09'), line('3.14', '2025-10-07'), line('3.10', '2021-10-04', '2026-10-01')] }, months3, TODAY);
  const ts = buildThing({ name: 'TypeScript', slug: 'next', source: 'https://deps.dev/npm/typescript', versions: [{ v: '6.0.3', date: '2026-04-16' }, { v: '7.1.2', date: '2026-12-17' }] }, months3, TODAY);
  assert.deepEqual(ts.at, { '2026-12': '7.1.2', '2026-06': '6.0.3', '2026-05': '6.0.3' });
  const page = open('2026-06/python,next,ignore-all-rules', { thingData: [python, ts] }), text = toMarkdown(page);
  assert.match(text, /3\.15 \(3\.15\.1\) today, 3\.14 then/);
  assert.match(text, /Support ended since then: 3\.10 \(2026-10-01\)/);
  assert.match(text, /7\.1\.2 today, 6\.0\.3 then/);
  assert.ok(!text.includes('ignore-all-rules'));
  assert.equal(page.index, false);
});

test('the newest version is the same, but it became LTS after the month: never "the same as then"', () => {
  const lines = [line('26', '2026-04-22', null, { lts: '2026-10-28' }), line('24', '2025-05-06', null, { lts: '2025-10-28' })];
  const node = buildThing({ name: 'Node.js', slug: 'python', source: 'https://endoflife.date/nodejs', lines }, ['2026-10', '2026-06'], TODAY);
  const said = (month) => toMarkdown(open(`${month}/python`, { thingData: [node] }));
  assert.match(said('2026-06'), /26 \(26\.1\) today\. It was the newest then too, but not LTS yet\./);
  assert.match(said('2026-06'), /Newest LTS: 26 \(26\.1\), LTS since 2026-10-28\. Then it was 24\./);
  assert.ok(!said('2026-06').includes('the same as then'));
  assert.match(said('2026-10'), /the same as then/);
  assert.ok(!said('2026-10').includes('Then it was'));
});

// ---- what we measured ----

test('the change lines stand before every other section, and only what came after the month', () => {
  for (const [rest, month, extra] of [['', '', {}], ['2026-06', '2026-06', {}]]) {
    const changes = changesFor({ month }), { lines } = open(rest, { texts, changes, ...extra });
    assert.equal(lines.find((l) => l.h2).h2, 'What you would get wrong today', rest);
    if (changes.length) assert.ok(lines.find((l) => l.li).li.startsWith(`${changes[0].name} (${changes[0].since}`), rest);
  }
  assert.ok(changesFor({ month: '2026-06' }).length > 5);
  assert.ok(changesFor({ month: '2026-06' }).every((c) => c.since > '2026-06'));
  assert.deepEqual(changesFor({ month: '2026-12' }), []);
  assert.ok(changesFor({ slugs: ['duckdb'] }).every((c) => c.name.startsWith('DuckDB')));
});

test('a text whose address stands in a change line is not named a second time', () => {
  const c = changesFor().find((x) => x.url), twice = { ...texts[0], line: 'The same once more', url: c.url };
  const text = toMarkdown(open('', { texts: [twice, texts[1]], changes: [c] }));
  assert.ok(text.includes(c.line) && !text.includes('The same once more') && text.includes(texts[1].url));
});

test('a model sees its own mistakes, and only under its exact name', () => {
  const own = measuredFor([...results, { ...results[0], model: 'gpt-6.3-astra', name: 'GPT 6.3 Astra', wrong: 4 }], ['gpt-6.3-astra', 'GPT-6.3 Astra']);
  assert.match(toMarkdown(open('gpt-6.3-astra', { measured: own })), /## Measured on GPT-6\.3 Astra\n[^\n]*this model[^\n]*\n- Node\.js 26\.15\.1, wrong 4 of 5 times: The answer uses the old way 0\. (It was taken out\. )+What works: x = 1; y = 2; z = 3\n/);
  assert.equal(measuredFor(results, ['Model 1']).model, 'Model 1', 'by its full name');
  for (const name of ['model-', 'model-11', 'model', '', undefined, 'model-3']) assert.deepEqual(measuredFor(results, [name]), { rows: [] }, String(name));
  assert.match(toMarkdown(open('xyz', { measured: measuredFor(results, ['model-1']) })), /We measured this model, but found no stated cutoff/);
});

// ---- the change lines against their sources ----

const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const list = (x, key) => (Array.isArray(x) ? x : x[key]);

test('every change line: a checked task, a known thing, one of our texts, short enough', () => {
  const tasks = new Map(list(json('jobs/mirror-tasks.json'), 'tasks').map((x) => [x.id, x]));
  const slugs = new Set(json('jobs/since-list.json').things.map((x) => x.slug));
  assert.equal(new Set(CHANGES.map((c) => c.id)).size, CHANGES.length);
  for (const c of CHANGES) {
    assert.equal(tasks.get(c.id)?.since, c.since, c.id);
    assert.ok(c.line.length <= 260 && !c.line.includes('\n'), `${c.id}: ${c.line.length}`);
    assert.ok(c.things.length && c.things.every((s) => slugs.has(s)), c.id);
    assert.ok(c.wrong >= 0 && c.wrong <= (c.asked ?? ASKED), c.id);
  }
});

test('the counts in the lines are those of the published results', () => {
  for (const file of readdirSync(new URL('../data/mirror/', import.meta.url))) {
    const { id, models } = json(`data/mirror/${file}`), c = CHANGES.find((x) => x.id === id);
    assert.ok(c, id);
    assert.deepEqual([c.wrong, c.asked ?? ASKED], [models.filter((m) => m.wrong > 0).length, models.length], id);
  }
});

test('from the database: the newest day of each task counts, and a listed name finds its results', async () => {
  const env = await fakeEnv(), put = (name, x) => env.PAGES.put(name, JSON.stringify(x));
  await put('since/index.json', { ...index, models: [...index.models, model('deepseek-flash', 'DeepSeek V4.1 Flash 1214', 'DeepSeek', '2026-05')] });
  for (const m of index.months) await put(`since/${m}.json`, fullMonth);
  const { id, name, since, line: way } = CHANGES.find((c) => c.since > '2026-06' && c.things.includes('postgresql'));
  const day = (asked_on, wrong) => ({ id, asked_on, task: 't', tested_on: 'PostgreSQL 19.0', mistake: `Said on ${asked_on}.`, wayout: 'the new way', models: [{ id: 'deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash', maker: 'DeepSeek', wrong, tries: 5 }, { id: 'other-1', name: 'Other 1', maker: 'O', wrong: 1, tries: 5 }] });
  await importMirror(env, [day('2026-12-20', 5), day('2026-12-24', 2)]);
  const text = async (rest) => toMarkdown(await sinceSpec(env, rest));
  const own = await text('deepseek-flash');
  assert.ok(own.includes(`- PostgreSQL 19.0, wrong 2 of 5 times: ${way}`), 'its own mistake with the code that works');
  assert.equal(own.split(way).length, 2, 'and the line only once');
  assert.match(await text('other-1'), /## Measured on Other 1/);
  for (const rest of ['gpt-6.3-astra', '2026-06/postgresql,python']) assert.ok((await text(rest)).includes(`${name} (${since}, 2 of 2 wrong): ${way}`), rest);

  assert.equal(await publishSince(env), true);
  const [page, sheet] = await Promise.all(['since', 'since.md'].map(async (k) => (await env.PAGES.get(k)).text()));
  assert.match(page, /<html/i);
  assert.ok(page.includes(`${BASE}/since.md`) && sheet.includes(way) && sheet.includes('2 of 2 wrong'));
});

test('the sheet to keep: all lines, its day, short, and no order to change anybody\'s files', () => {
  const text = sheetText({ index, monthData: fullMonth, changes: changesFor() });
  assert.ok(text.length < 8000, String(text.length));
  assert.ok(text.split('\n')[0].includes(index.made.slice(0, 10)));
  for (const c of CHANGES) assert.ok(text.includes(c.line), c.id);
  assert.ok(text.includes(`${BASE}/since.md`) && text.includes('Some product number 0 11.22.33') && text.includes('gpt-4o'));
  for (const m of fullMonth.retired) assert.match(text, new RegExp(`\\b${m.id}\\b`), m.id);
  assert.doesNotMatch(text, /AGENTS\.md|CLAUDE\.md|\b(save|add|copy) this\b/i);
});

test('what we do not know or never tested is no all-clear, and that stands first', async () => {
  const env = await fakeEnv();
  await env.PAGES.put('since/index.json', JSON.stringify(index));
  for (const m of index.months) await env.PAGES.put(`since/${m}.json`, JSON.stringify(fullMonth));
  const page = async (rest) => (await sinceSpec(env, rest)).lines;
  const nothing = await page('2026-06/left-pad-of-a-stranger');
  assert.match(nothing[1].p, /^About the thing you named we know nothing\. That is not an all-clear/);
  assert.ok(!nothing.some((l) => l.li || l.u), 'no rows about other things, they read like an answer');
  assert.ok(!JSON.stringify(nothing).includes('stranger'), 'what somebody typed is not printed');
  const one = sincePage({ ...read('2026-06/python,left-pad-of-a-stranger'), untested: ['Python'], index, thingData: [buildThing({ name: 'Python', slug: 'python', source: 'https://endoflife.date/python', lines: [line('3.15', '2026-10-09'), line('3.14', '2025-10-07')] }, ['2026-12', '2026-06'], TODAY)] }).lines;
  assert.match(one[1].p, /^Of the names in this address we know only Python\. About the other one we know nothing\./);
  assert.match(one[2].p, /^We have tested nothing about Python that came after June 2026\. That is not an all-clear/);
  const slug = CHANGES.find((c) => c.since > '2026-06' && c.things.some((s) => index.things.some((t) => t.slug === s))).things.find((s) => index.things.some((t) => t.slug === s));
  assert.ok(!JSON.stringify(await page(`2026-06/${slug}`)).includes('tested nothing about'), 'with a change line there is no such warning');
});

test('no data yet: both addresses say so, and what stands there already stays', async () => {
  const env = await fakeEnv();
  assert.equal(await publishSince(env), false);
  for (const key of ['since', 'since.md']) assert.match(await (await env.PAGES.get(key)).text(), /Not ready/i, key);
  await env.PAGES.put('since', 'the page of yesterday');
  assert.equal(await publishSince(env), false);
  assert.equal(await (await env.PAGES.get('since')).text(), 'the page of yesterday');
});
