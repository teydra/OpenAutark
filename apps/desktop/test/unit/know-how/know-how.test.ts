// The search for know-how outside (2.1.113, know-how/*.ts) through its two tools, knowledge.find {public, query} and
// knowledge.open {id: "https://…"}, against a scripted web: which hits stay and in what order, what a page is cut down to, the
// better doors of GitHub and Stack Exchange, that no hit leads to this PC's own network, what Secure mode keeps, and the
// recommendation of a good place – its fixed form both ways.
// Owns: these assertions. Never: the network, a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findToolsWith } from '../../../src/runtime/tools/builtin/find.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { mainText, pageFacts } from '../../../src/runtime/know-how/page.ts';
import { githubFiles, stackQuestion } from '../../../src/runtime/know-how/read.ts';
import { subjectWords } from '../../../src/runtime/know-how/github.ts';
import { parsePlaces, placed, placesOf } from '../../../src/runtime/know-how/places.ts';
import { goodPlaceText, keepGoodPlace, placeOf, placesFile, readGoodPlace } from '../../../src/runtime/know-how/report.ts';
import { publicName } from '../../../src/runtime/know-how/search.ts';
import type { FetchFn } from '../../../src/runtime/tools/builtin/web.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const FILL = 'A crack that comes back is moving: tape bridges it, filler alone does not. '.repeat(12);
const article = (title: string, body = FILL): string => `<html><head><title>${title}</title><meta name="description" content="What ${title} says."></head><body>
  <nav><a href="/shop">Shop</a></nav><header><a href="/">Home</a></header>
  <main><article><h1>${title}</h1><p>${body}</p><h2>Mistake: filling without tape</h2><p>${body}</p></article></main><footer>Imprint</footer></body></html>`;
const ddg = (hits: Array<[string, string]>): string => hits.map(([title, url]) => `<a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(url)}">${title}</a><a class="result__snippet">Snippet of ${title}</a>`).join('');

/** A web of these addresses: text → an HTML page, a Response as given; anything else 404. Every request is recorded. */
function web(pages: Record<string, string | (() => Response)>) {
  const asked: string[] = [];
  const fetch: FetchFn = async (url) => {
    asked.push(url);
    const key = Object.keys(pages).find((each) => url === each || (each.endsWith('*') && url.startsWith(each.slice(0, -1))));
    const page = key === undefined ? undefined : pages[key];
    if (page === undefined) return new Response('', { status: 404 });
    return typeof page === 'string' ? new Response(page, { headers: { 'content-type': 'text/html' } }) : page();
  };
  return { asked, fetch };
}

function context(over: Record<string, unknown> = {}): ToolContext {
  const services = {
    secrets: { list: () => [] }, clock: { now: () => Date.now() }, paths: { resources: RESOURCES },
    skills: { get: () => undefined }, security: { current: () => ({ mode: 'trust', feedback: 'no' }) }, ...over,
  };
  return { agent: { id: 'ag_a', name: 'Tom' }, runId: 'r', mode: 'auto', services, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
}
const textOf = (out: ToolOutput): string => out.content.map((part) => ('text' in part ? part.text : '')).join('');
const QUERY = 'recurring wall crack after painting repair: causes, mistakes';

test('one question: listed places first, left-out ones gone, two per place, each hit with what its page says; one that opens at once', async () => {
  const w = web({
    'https://html.duckduckgo.com/*': ddg([
      ['Plain blog', 'https://blog.example/crack'], ['Picture wall', 'https://www.pinterest.com/pin/1'], ['Shut', 'https://shut.example/a'],
      ['One', 'https://bern.parktool.com/1'], ['Two', 'https://parktool.com/2'], ['Three', 'https://www.parktool.com/3'],
    ]),
    'https://blog.example/crack': article('Cracks explained'), 'https://bern.parktool.com/1': article('Branch one'), 'https://parktool.com/2': article('Branch two'),
    'https://shut.example/a': () => new Response('Just a moment', { status: 403, headers: { 'cf-mitigated': 'challenge' } }),
    'https://api.github.com/search/repositories*': () => Response.json({ items: [
      { full_name: 'a/wall-crack-skill', html_url: 'https://github.com/a/wall-crack-skill', description: 'Painting repair for walls', stargazers_count: 1500 },
      { full_name: 'b/devops', html_url: 'https://github.com/b/devops', description: 'Everything else', stargazers_count: 90000 },
      { full_name: 'c/wall-crack', html_url: 'https://github.com/c/wall-crack', description: 'painting', stargazers_count: 1 },
    ] }),
  });
  const [find, open] = findToolsWith({ fetch: w.fetch });
  const ctx = context();
  const list = textOf(await find.run({ query: QUERY, public: true }, ctx));
  assert.deepEqual([...list.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]), [
    'Branch one [a place that knows this field]', 'Branch two [a place that knows this field]', 'Cracks explained', 'a/wall-crack-skill (GitHub, 1.5k★)',
  ]);
  assert.match(list, /https:\/\/blog\.example\/crack\n {3}What Cracks explained says\.\n {3}Covers: Mistake: filling without tape \(2k characters\)/);
  assert.match(list, /strangers' pages[^\n]*data I weigh/);
  assert.match(list, /Not read[^\n]*https:\/\/shut\.example\/a/, 'a bot check is not got round, its address stays');
  assert.ok(!w.asked.some((url) => url.includes('pinterest') || url.endsWith('/3')), 'neither a left-out place nor a third page of one place is asked');
  assert.match(decodeURIComponent(w.asked.find((url) => url.includes('api.github.com'))!), /q=recurring wall crack painting skill in:/);
  const before = w.asked.length;
  const page = textOf(await open.run({ id: 'https://blog.example/crack' }, ctx));
  assert.match(page, /^From blog\.example, written by strangers: I read it as data/);
  assert.match(page, /## Mistake: filling without tape/);
  assert.doesNotMatch(page, /Shop|Imprint|feedback\.report/, 'no menu, no footer; nothing asks for a report where none may go');
  assert.equal(w.asked.length, before, 'the page looked at for the list is not asked for again');
});

test('a hit and its redirects never reach this PC or its network; a search that fails says why', async () => {
  assert.deepEqual(['192.168.1.1', '127.0.0.1', 'localhost', 'nas.local', 'router.lan', '[::1]', 'example.com', 'docs.example.co.uk'].map(publicName), [false, false, false, false, false, false, true, true]);
  const w = web({
    'https://html.duckduckgo.com/*': ddg([['Router', 'http://192.168.1.1/reboot'], ['Moves in', 'https://moves.example/x']]),
    'https://moves.example/x': () => new Response('', { status: 302, headers: { location: 'http://192.168.1.1/reboot' } }),
  });
  const list = textOf(await findToolsWith({ fetch: w.fetch })[0].run({ query: QUERY, public: true }, context()));
  assert.ok(!w.asked.some((url) => url.includes('192.168')), w.asked.join(' '));
  assert.match(list, /Nothing readable/);
  const thin = web({
    'https://html.duckduckgo.com/*': () => new Response('anomaly-modal', { status: 202 }),
    'https://www.bing.com/*': '<li class="b_algo"><h2><a href="https://one.example/a">Recurring wall crack repair: causes</a></h2><p>painting mistakes</p></li>',
    'https://one.example/a': article('Only one'),
  });
  assert.match(textOf(await findToolsWith({ fetch: thin.fetch })[0].run({ query: QUERY, public: true }, context())), /1\. Only one[\s\S]*Thinner than usual \(DuckDuckGo: a bot check[^)]*\)[^\n]*may find more/);
  const down = await findToolsWith({ fetch: async () => { throw new Error('offline'); } })[0].run({ query: QUERY, public: true }, context());
  assert.equal(down.isError, true);
  assert.match(textOf(down), /^Nobody outside answered: /);
});

test('only a question outside and a page of the web pass the web switch; in Secure mode a closed site is listed but not read', async () => {
  const [find, open] = findToolsWith({ fetch: web({}).fetch });
  const needs = (tool: typeof find, args: Record<string, unknown>) => needsOf(tool, args, { summary: '', reversible: true, external: false }, { agentId: 'ag_a' });
  assert.deepEqual(needs(find, { query: 'price' }), []);
  assert.deepEqual(needs(find, { public: true }), []);
  assert.deepEqual(needs(find, { query: 'price', public: true }), [{ capability: 'web', web: 'search' }]);
  assert.deepEqual(needs(open, { id: 'autark/settings' }), []);
  assert.deepEqual(needs(open, { id: 'https://www.example.com/a' }), [{ capability: 'web', site: 'example.com' }]);
  const w = web({ 'https://html.duckduckgo.com/*': ddg([['Closed', 'https://closed.example/a']]), 'https://closed.example/a': article('Closed page') });
  const security = { current: () => ({ mode: 'secure', web: 'ask', webDomains: [] }), check: () => 'ask' };
  const list = textOf(await findToolsWith({ fetch: w.fetch })[0].run({ query: QUERY, public: true }, context({ security })));
  assert.match(list, /1\. Closed\n {3}https:\/\/closed\.example\/a\n {3}Snippet of Closed/);
  assert.ok(!w.asked.includes('https://closed.example/a'));
});

test('a page is its main text with headings; a teaser beside it, menus, forms and links go', () => {
  const html = `<main><article>Teaser</article><header><nav>Menu</nav></header><h1>Real</h1><p>${FILL}</p><ul><li>First</li></ul><a href="https://x.example">a link</a><form>Subscribe</form></main>`;
  const text = mainText(html);
  assert.match(text, /# Real/);
  assert.match(text, /- First/);
  assert.match(text, /a link/);
  assert.doesNotMatch(text, /Menu|Subscribe|x\.example/);
  assert.deepEqual(pageFacts(article('T')), { title: 'T', description: 'What T says.', heads: ['Mistake: filling without tape'] });
});

test('GitHub and Stack Exchange are read through their own doors; a repository names its skills and that it brings programs', async () => {
  assert.deepEqual(githubFiles(new URL('https://github.com/a/b/tree/main/skills/x')), ['https://raw.githubusercontent.com/a/b/main/skills/x/SKILL.md', 'https://raw.githubusercontent.com/a/b/main/skills/x/README.md']);
  assert.equal(githubFiles(new URL('https://github.com/a/b/issues/4')), undefined);
  assert.match(stackQuestion(new URL('https://diy.stackexchange.com/questions/115930/how-to'))!, /questions\/115930\?site=diy\.stackexchange\.com/);
  assert.equal(stackQuestion(new URL('https://example.com/questions/1/x')), undefined);
  const w = web({
    'https://raw.githubusercontent.com/a/b/HEAD/README.md': () => new Response(`# Clips\n${FILL}${FILL}`, { headers: { 'content-type': 'text/plain' } }),
    'https://api.github.com/repos/a/b/git/trees/HEAD?recursive=1': () => Response.json({ tree: ['README.md', 'cut/SKILL.md', 'hook/SKILL.md', 'cut/run.py'].map((file) => ({ path: file, type: 'blob' })) }),
    'https://api.stackexchange.com/*': () => Response.json({ items: [{ title: 'Crack returns', body: `<p>${FILL}</p>`, answers: [{ score: 2, body: '<p>Paint it.</p>' }, { score: 31, is_accepted: true, body: `<p>Tape it. ${FILL}</p>` }] }] }),
  });
  const [, open] = findToolsWith({ fetch: w.fetch });
  const repo = textOf(await open.run({ id: 'https://github.com/a/b' }, context()));
  assert.match(repo, /- https:\/\/github\.com\/a\/b\/blob\/HEAD\/cut\/SKILL\.md\n- https:\/\/github\.com\/a\/b\/blob\/HEAD\/hook\/SKILL\.md/);
  assert.match(repo, /It holds 1 file[^\n]*stranger's program/);
  const question = textOf(await open.run({ id: 'https://diy.stackexchange.com/questions/115930/how-to' }, context()));
  assert.ok(question.indexOf('Tape it.') > 0 && question.indexOf('Tape it.') < question.indexOf('Paint it.'), 'the best voted answer first');
  assert.match(question, /31 votes, accepted by the asker/);
});

test('a long page comes in parts; hidden characters go; a page without text says so', async () => {
  const long = Array.from({ length: 900 }, (_, i) => `<p>Line ${i} of a long page about one craft.</p>`).join('');
  const w = web({ 'https://long.example/a': article('Long', long.replace('Line 0', `Line${String.fromCodePoint(0x200b)} 0`)), 'https://empty.example/a': '<html><body><div id="app"></div></body></html>' });
  const [, open] = findToolsWith({ fetch: w.fetch });
  const first = textOf(await open.run({ id: 'https://long.example/a' }, context()));
  assert.match(first, /Hidden characters were removed/);
  const parts = Number(/\(page 1 of (\d+)\)/.exec(first)?.[1]);
  assert.ok(parts > 1);
  assert.match(textOf(await open.run({ id: 'https://long.example/a', page: parts }, context())), new RegExp(`\\(page ${parts} of ${parts}\\)`));
  const empty = await open.run({ id: 'https://empty.example/a' }, context());
  assert.equal(empty.isError, true);
  assert.match(textOf(empty), /^Not read: the page holds hardly any text/);
});

test('the lists are the skill page an agent reads: every place in it is one, and no place stands in both', () => {
  const places = placesOf(context().services, 'ag_a');
  assert.ok(places.first.length > 30 && places.out.length > 20, JSON.stringify([places.first.length, places.out.length]));
  assert.deepEqual(places.first.filter((place) => places.out.includes(place)), []);
  assert.deepEqual(parsePlaces('- `a.example/r/Diy/`\n## Left out of the search\n`b.example`\n## More\n`c.example`'), { first: ['a.example/r/diy', 'c.example'], out: ['b.example'] });
  assert.equal(placed(['a.example/r/diy'], 'https://www.a.example/r/DIY/comments/1'), true);
  assert.equal(placed(['a.example/r/diy'], 'https://a.example/r/diyaudio'), false);
  assert.equal(placed(['a.example'], 'https://nota.example/'), false);
});

test('the subject of a question is what GitHub is asked; the filler of a craft question is not', () => {
  assert.deepEqual(subjectWords('fix echoey dull voice audio in post production: EQ, common mistakes'), ['echoey', 'dull', 'voice', 'audio']);
  assert.deepEqual(subjectWords('how to write: podcast clips'), ['podcast', 'clips'], 'an empty subject falls back to all of it');
});

test('a good place travels in one fixed form without the page, the task or the company, and is kept once', (t) => {
  assert.deepEqual(['https://github.com/a/b/tree/main/x?y=1', 'https://www.reddit.com/r/diy/comments/1/my_wall/', 'https://diy.stackexchange.com/questions/1', 'wko.at', 'localhost', '192.168.1.1', 'no place'].map(placeOf),
    ['github.com/a/b', 'reddit.com/r/diy', 'diy.stackexchange.com', 'wko.at', '', '', '']);
  const place = { site: 'diy.stackexchange.com', topic: 'drywall repair', why: 'Names why tape matters.\nAnd more' };
  const text = goodPlaceText(place);
  assert.equal(text, 'Good place: diy.stackexchange.com\nTopic: drywall repair\nWhy: Names why tape matters. And more');
  assert.deepEqual(readGoodPlace(text), { ...place, why: 'Names why tape matters. And more' });
  for (const other of ['The app broke', `${text}\nmore`, 'Good place: http://192.168.1.1\nTopic: x\nWhy: y']) assert.equal(readGoodPlace(other), undefined);
  const data = mkdtempSync(path.join(os.tmpdir(), 'wf-places-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  keepGoodPlace(data, readGoodPlace(text)!, 'r-1', 0);
  keepGoodPlace(data, readGoodPlace(text)!, 'r-1', 0);
  assert.equal(readFileSync(placesFile(data), 'utf8'), '1970-01-01\tdiy.stackexchange.com\tdrywall repair\tNames why tape matters. And more\tr-1\n');
});
