// The search for know-how outside (2.1.113, know-how/*.ts) through its two tools, knowledge.find {public, query} and
// knowledge.open {id: "https://…"}, against a scripted web: which hits stay and in what order, what a page is cut down to, the
// better doors of GitHub and Stack Exchange, that no hit leads to this PC's own network, what Secure mode keeps, and the
// recommendation of a good place – its fixed form both ways.
// Owns: these assertions. Never: the network, a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { findToolsWith } from '../../../src/runtime/tools/builtin/find.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { mainText, pageFacts } from '../../../src/runtime/know-how/page.ts';
import { githubFiles, stackQuestion } from '../../../src/runtime/know-how/read.ts';
import { subjectWords } from '../../../src/runtime/know-how/github.ts';
import { parsePlaces, placed, placesOf } from '../../../src/runtime/know-how/places.ts';
import { craftList, toldList, whoSpeaks, type Found } from '../../../src/runtime/know-how/order.ts';
import { goodPlaceText, keepGoodPlace, placeOf, placesFile, readGoodPlace } from '../../../src/runtime/know-how/report.ts';
import { openWebAgent, publicAddress, publicHost, publicName, type AddressesOf } from '../../../src/runtime/know-how/public-host.ts';
import type { FetchFn } from '../../../src/runtime/tools/builtin/web.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const FILL = 'A crack that comes back is moving: tape bridges it, filler alone does not. '.repeat(12);
const article = (title: string, body = FILL): string => `<html><head><title>${title}</title><meta name="description" content="What ${title} says."></head><body>
  <nav><a href="/shop">Shop</a></nav><header><a href="/">Home</a></header>
  <main><article><h1>${title}</h1><p>${body}</p><h2>Mistake: filling without tape</h2><p>${body}</p></article></main><footer>Imprint</footer></body></html>`;
const ddg = (hits: Array<[string, string]>): string => hits.map(([title, url]) => `<a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(url)}">${title}</a><a class="result__snippet">Snippet of ${title}</a>`).join('');

/** A web of these addresses: text → an HTML page, a Response as given; anything else 404. Every request is recorded. `names`: what a name stands for, an address of the open web where none is given. */
function web(pages: Record<string, string | (() => Response)>, names: Record<string, string[]> = {}) {
  const asked: string[] = [];
  const fetch: FetchFn = async (url) => {
    asked.push(url);
    const key = Object.keys(pages).find((each) => url === each || (each.endsWith('*') && url.startsWith(each.slice(0, -1))));
    const page = key === undefined ? undefined : pages[key];
    if (page === undefined) return new Response('', { status: 404 });
    return typeof page === 'string' ? new Response(page, { headers: { 'content-type': 'text/html' } }) : page();
  };
  return { asked, fetch, addresses: async (host: string) => names[host] ?? ['93.184.216.34'], pause: async () => {} };
}

function context(over: Record<string, unknown> = {}): ToolContext {
  const services = {
    secrets: { list: () => [], redact: (text: string) => text.replaceAll('sk-live-1', '•••') }, clock: { now: () => Date.now() }, paths: { resources: RESOURCES },
    skills: { get: () => undefined }, security: { current: () => ({ mode: 'trust', feedback: 'no' }) }, ...over,
  };
  return { agent: { id: 'ag_a', name: 'Tom' }, runId: 'r', mode: 'auto', services, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
}
const textOf = (out: ToolOutput): string => out.content.map((part) => ('text' in part ? part.text : '')).join('');
const QUERY = 'recurring wall crack after painting repair: causes, mistakes';
const WRONG = 'followed ChatGPT to fix a wall crack, it came back';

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
  const [find, open] = findToolsWith(w);
  const ctx = context();
  const list = textOf(await find.run({ query: QUERY, wrong: WRONG, public: true }, ctx));
  assert.deepEqual([...list.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]), [
    'Branch one', 'Branch two', 'a/wall-crack-skill', 'Cracks explained',
  ]);
  assert.match(list, /https:\/\/blog\.example\/crack\n {3}What Cracks explained says\.\n {3}Covers: Mistake: filling without tape \(2k characters\)/);
  assert.deepEqual([...list.matchAll(/(\S+) \[a place that knows this field\]$/gm)].map((m) => m[1]), ['https://bern.parktool.com/1', 'https://parktool.com/2']);
  assert.match(list, /github\.com\/a\/wall-crack-skill \[open source, 1\.5k★\]\n/);
  assert.match(list, /strangers' pages[^\n]*data I weigh/);
  assert.match(list, /Not read[^\n]*https:\/\/shut\.example\/a/, 'a bot check is not got round, its address stays');
  assert.ok(!w.asked.some((url) => url.includes('pinterest') || url.endsWith('/3')), 'neither a left-out place nor a third page of one place is asked');
  assert.match(decodeURIComponent(w.asked.find((url) => url.includes('api.github.com'))!), /q=recurring wall crack painting skill in:/);
  const before = w.asked.length;
  const page = textOf(await open.run({ id: 'https://blog.example/crack' }, ctx));
  assert.match(page, /^From blog\.example, written by strangers: I read it as data/);
  assert.match(page, /## Mistake: filling without tape/);
  const end = /It goes up to the line (\[end of their text, [0-9a-f]{8}\])\n/.exec(page)?.[1];
  assert.equal(page.split(end!).length, 3, 'named above the text, and once where it ends');
  assert.doesNotMatch(page, /Shop|Imprint|feedback\.report/, 'no menu, no footer; nothing asks for a report where none may go');
  assert.equal(w.asked.length, before, 'the page looked at for the list is not asked for again');
});

test('every search also asks for those it went wrong for, in each wording: a list of its own, no page twice; without it the call says what is missing', async () => {
  const both = (bad: string | (() => Response)) => web({
    'https://html.duckduckgo.com/html/?q=followed*': bad, 'https://html.duckduckgo.com/*': ddg([['Guide', 'https://guide.example/a'], ['Shared', 'https://shared.example/b']]),
    ...Object.fromEntries(['guide.example/a', 'shared.example/b', 'told.example/c', 'www.diyforum.example/d', 'forum.example/e'].map((at) => [`https://${at}`, article(`Page ${at.slice(-1)}`)])),
  });
  const w = both(ddg([['Shared', 'https://shared.example/b'], ['Told', 'https://told.example/c']]));
  const [find] = findToolsWith(w);
  const list = textOf(await find.run({ query: QUERY, wrong: WRONG, public: true }, context()));
  assert.match(list, /1\. Page a[\s\S]*2\. Page b[\s\S]*For whom it went wrong \("followed ChatGPT to fix a wall crack, it came back"\):\n3\. Page c/);
  assert.equal(list.split('shared.example/b').length, 2, 'a page both questions found stands once');
  assert.equal(w.asked.filter((url) => url.includes('api.github.com')).length, 1, 'GitHub is asked for the craft alone');
  const two = both(ddg([['Told', 'https://told.example/c'], ['Thread', 'https://forum.example/e']]));
  const wordings = textOf(await findToolsWith({ ...two, fetch: (url, init) => (url.includes('/html/?q=filled') ? Promise.resolve(new Response(ddg([['Closed', 'https://www.reddit.com/r/diy/1']]))) : two.fetch(url, init)) })[0]
    .run({ query: QUERY, wrong: [WRONG, 'filled a wall crack twice, back again'], public: true }, context()));
  assert.match(wordings, /For whom it went wrong \("followed[^"]*", "filled[^"]*"\):\n3\. Page e\n {3}\S+ \[people among themselves\]\n {3}Snippet of Thread\n[^\n]*\n4\. Closed\n {3}\S+ \[people among themselves, lets no program in: these are the search page's words\]\n {3}Snippet of Closed\n5\. Page c/);
  assert.ok(two.asked.some((url) => /q=followed.*forum/.test(url)), 'asked where people tell such things');
  const none = textOf(await findToolsWith(both(() => new Response('anomaly-modal', { status: 202 })))[0].run({ query: QUERY, wrong: WRONG, public: true }, context()));
  assert.match(none, /1\. Page a[\s\S]*Missing here: "followed[^\n]*" got no answer \(DuckDuckGo: a bot check/, 'the first list stands, and the answer says what is not in it');
  assert.doesNotMatch(none, /No one for whom/, 'nobody answered, so nothing is said about whether there is one');
  const empty = both(ddg([]));
  assert.match(textOf(await findToolsWith(empty)[0].run({ query: QUERY, wrong: WRONG, public: true }, context())), /1\. Page a[\s\S]*(?:No one for whom|Missing here)/);
  const strays = both(() => new Response('anomaly-modal', { status: 202 }));
  const elsewhere: string[] = [];
  const mixed = textOf(await findToolsWith({ ...strays, fetch: async (url, init) => (/bing\.com|seznam\.cz/.test(url) && elsewhere.push(url)
    ? new Response('<li class="b_algo"><h2><a href="https://told.example/c">ChatGPT followed: wall crack forum</a></h2><p>came back</p></li>') : strays.fetch(url, init)) })[0]
    .run({ query: QUERY, wrong: WRONG, public: true }, context()));
  assert.match(mixed, /1\. Page a[\s\S]*Missing here: "followed/);
  assert.doesNotMatch(mixed, /told\.example/, 'a page that mixes in what nobody asked for is no witness');
  assert.deepEqual(elsewhere, [], 'so the words do not go there at all');
  const refused = both(ddg([['Told', 'https://told.example/c']]));
  let open = 0, most = 0;
  const order: string[] = [];
  const half = textOf(await findToolsWith({ ...refused, fetch: async (url, init) => {
    if (!url.startsWith('https://html.duckduckgo.com/')) return refused.fetch(url, init);
    order.push(new URL(url).searchParams.get('q')!.split(' ')[0]);
    most = Math.max(most, ++open);
    await new Promise((resolve) => setTimeout(resolve, 5));
    open--;
    return order.at(-1) === 'filled' ? new Response('anomaly-modal', { status: 202 }) : refused.fetch(url, init);
  } })[0].run({ query: QUERY, wrong: ['filled a wall crack twice, back again', WRONG], public: true }, context()));
  assert.deepEqual([order, most], [['recurring', 'filled', 'followed'], 1], 'one question at a time, the craft first');
  assert.match(half, /1\. Page a[\s\S]*\n3\. Page c[\s\S]*Missing here: "filled a wall crack twice, back again" got no answer \(/, 'a refused question empties nothing: what the others brought is shown');
  const before = w.asked.length, missing = await find.run({ query: QUERY, public: true }, context());
  assert.equal(missing.isError, true);
  assert.match(textOf(missing), /^`wrong` is missing/);
  assert.equal(w.asked.length, before, 'nothing goes out until both are there');
});

test('DuckDuckGo turns a question away: the next one waits 12 s, and when that one is turned away too no further one is asked', async () => {
  const w = web({ 'https://www.bing.com/*': '<li class="b_algo"><h2><a href="https://one.example/a">Recurring wall crack repair: causes</a></h2><p>painting mistakes</p></li>', 'https://one.example/a': article('Only one') });
  const run = async (turnedAway: readonly number[]) => {
    const events: string[] = [];
    let question = 0;
    const fetch: FetchFn = async (url, init) => {
      if (!url.startsWith('https://html.duckduckgo.com/')) return w.fetch(url, init);
      events.push(new URL(url).searchParams.get('q')!.split(' ')[0]);
      return turnedAway.includes(++question) ? new Response('anomaly-modal', { status: 202 }) : new Response(ddg([]));
    };
    const find = findToolsWith({ ...w, fetch, pause: async (ms) => { events.push(`${ms / 1_000} s`); } })[0];
    return { events, list: textOf(await find.run({ query: QUERY, wrong: ['filled a wall crack twice, back again', WRONG], public: true }, context())) };
  };
  assert.deepEqual((await run([])).events, ['recurring', 'filled', 'followed']);
  assert.deepEqual((await run([1])).events, ['recurring', '12 s', 'filled', 'followed'], 'once one gets through, the next goes at once');
  assert.deepEqual((await run([2])).events, ['recurring', 'filled', '12 s', 'followed']);
  const blocked = await run([1, 2]);
  assert.deepEqual(blocked.events, ['recurring', '12 s', 'filled']);
  assert.match(blocked.list, /Missing here: [^\n]*"followed[^\n]*" got no answer \(not asked, DuckDuckGo had turned away the two before it\)/);
});

test('a refusal counts at once, also while the weaker pages are still being asked', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = web({ 'https://one.example/a': article('Only one') });
  const events: string[] = [];
  let next = (): void => {};
  const further = new Promise<void>((resolve) => { next = resolve; }); // the next question went on, with or without a pause
  const fetch: FetchFn = async (url, init) => {
    if (url.startsWith('https://www.bing.com/')) { // asked after the refusal; it answers only once the 3 s for one question are over
      t.mock.timers.tick(3_000);
      await further;
      return new Response('<li class="b_algo"><h2><a href="https://one.example/a">Recurring wall crack repair: causes</a></h2><p>painting mistakes</p></li>');
    }
    if (!url.startsWith('https://html.duckduckgo.com/')) return w.fetch(url, init);
    if (events.push(new URL(url).searchParams.get('q')!.split(' ')[0]) === 1) return new Response('anomaly-modal', { status: 202 });
    next();
    return new Response(ddg([]));
  };
  const find = findToolsWith({ ...w, fetch, pause: async (ms) => { events.push(`${ms / 1_000} s`); next(); } })[0];
  await find.run({ query: QUERY, wrong: ['filled a wall crack twice, back again', WRONG], public: true }, context());
  assert.deepEqual(events, ['recurring', '12 s', 'filled', 'followed']);
});

test('control characters of a page and of the search page reach no line an agent reads', async () => {
  const w = web({ 'https://html.duckduckgo.com/*': ddg([['Told\u0007', 'https://control.example/c']]), 'https://control.example/c': article('Red \u001b[31malarm\u009b') }); // an address of its own: pages read lately are kept for the whole file
  const list = textOf(await findToolsWith(w)[0].run({ query: QUERY, wrong: WRONG, public: true }, context()));
  assert.match(list, /Red \[31malarm/);
  assert.doesNotMatch(list, /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/);
});

test('a slow search page: each question still waits its three seconds, counted from the one before it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const began: number[] = [];
  let now = 0, over = false;
  const slow: FetchFn = async (url) => {
    if (!url.startsWith('https://html.duckduckgo.com/')) return new Response('', { status: 404 });
    began.push(now);
    return new Promise((resolve) => { setTimeout(() => resolve(new Response(ddg([]))), 8_000); });
  };
  const done = findToolsWith({ ...web({}), fetch: slow })[0].run({ query: QUERY, wrong: [WRONG, 'filled a wall crack twice, back again'], public: true }, context()).finally(() => { over = true; });
  for (; !over && now < 60_000; now += 500) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(500);
  }
  await done;
  assert.deepEqual(began.slice(0, 3).map((at) => Math.round(at / 1_000)), [0, 3, 6]);
});

test('two wordings that come as the text of a list are two questions; words that only begin with a bracket stay one', async () => {
  const asked = async (wrong: string | string[]) => {
    const w = web({ 'https://html.duckduckgo.com/*': ddg([]) });
    await findToolsWith(w)[0].run({ query: QUERY, wrong, public: true }, context());
    return w.asked.filter((url) => url.startsWith('https://html.duckduckgo.com/')).slice(1).map((url) => new URL(url).searchParams.get('q'));
  };
  const two = [WRONG, 'filled a wall crack twice, back again'], both = two.map((each) => `${each} forum`);
  assert.deepEqual(await asked(two), both);
  assert.deepEqual(await asked(JSON.stringify(two)), both);
  assert.deepEqual(await asked('[solved] wall crack came back'), ['[solved] wall crack came back forum']);
});

test('the order: open source before a page that speaks mostly of itself; for whom it went wrong, forums first and one from each wording in turn', () => {
  const page = (text: string) => ({ title: '', description: '', heads: [], text });
  const found = (url: string, more: Partial<Found> = {}): Found => ({ title: url, url, snippet: '', page: page('A method. '.repeat(200)), ...more });
  const at = (list: Found[]) => list.map((each) => each.url.replace('https://', ''));
  const advert = found('https://www.postpilot.example.com/blog', { page: page(`${'Post Example does it for you. '.repeat(20)}${'Text. '.repeat(100)}`) });
  const repo = found('https://github.com/a/postpilot', { stars: 90, page: undefined, snippet: 'postpilot '.repeat(20) });
  assert.deepEqual(at(craftList([advert, found('https://blog.example.net/a'), found('https://shut.example.org/b', { shut: true, page: undefined }), repo, found('https://hbr.org/c', { known: true })])),
    ['hbr.org/c', 'github.com/a/postpilot', 'blog.example.net/a', 'www.postpilot.example.com/blog']);
  assert.equal(whoSpeaks(advert), 'says its own name 20 times');
  assert.equal(whoSpeaks({ ...advert, asked: 'what to post, example by example' }), '', 'a name that is a word of the question is the subject, no advert');
  assert.equal(whoSpeaks(found('https://blog.example.net/a')), '', 'nothing is said where nothing can be seen');
  assert.deepEqual(['https://seller.example.net/reddit-marketing/food', 'https://old.reddit.com/r/a/1', 'https://seller.example.net/forum/2'].map((url) => whoSpeaks(found(url))),
    ['', 'people among themselves', 'people among themselves'], 'the name of a forum in somebody else\'s path is what he sells');
  const among = (urls: string[]) => urls.filter((url) => whoSpeaks(found(url)) === 'people among themselves');
  const forums = ['https://www.eltern-forum.example/a', 'https://br-forum.example/b', 'https://forum-haus.example/c', 'https://haus.example/forum-garten/d', 'https://haus.example/questions/12', 'https://talk.haus.example/e', 'https://haus.example/viewtopic.php?t=1', 'https://news.ycombinator.com/item?id=1', 'https://haus.example/topic/12-damp'];
  assert.deepEqual(among(forums), forums);
  assert.deepEqual(among(['https://www.red-gate.com/simple-talk/databases/a', 'https://lecoursgratuit.com/questions-entretien-embauche/', 'https://haus.example/a?back=/forum/', 'https://www.ycombinator.com/library/a', 'https://haus.example/think/topics/damp']), [],
    'an everyday word inside a name, and what stands behind the question mark, make no forum');
  assert.equal(whoSpeaks(found('https://blog.sap.com/a', { page: page('This blog on a blog. '.repeat(40)) })), '', 'the name is the site\'s, not the word before it');
  const named = (url: string, name: string) => whoSpeaks(found(url, { page: page(`${name} says so. `.repeat(40)) }));
  assert.deepEqual([named('https://news.example.at/a', 'News'), named('https://news.orf.at/a', 'News'), named('https://blog.dhl.de/a', 'Blog'), named('https://shop.seller.co.uk/a', 'Seller'), named('https://github.com/a/b/issues/27896', 'GitHub')],
    ['', '', '', 'says its own name 40 times', 'people among themselves'], 'nor before a short name with a country\'s ending; an issue on GitHub is people telling a case, no advert for GitHub');
  const speaks = (url: string, text: string) => whoSpeaks(found(url, { page: page(text.repeat(20)) }));
  assert.deepEqual([speaks('https://note.com/a', 'Your notes, release notes and notebooks. '), speaks('https://moto.pl/a', 'Motorsport, motocykle. ')], ['', ''], 'the name is a word, not a run of letters inside another');
  const own = [speaks('https://www.opus.pro/a', 'OpusClip cuts it. '), speaks('https://note.com/b', 'On note you write. '), speaks('https://note.com/c', 'Plans, NICENote, Legal. '), speaks('https://note.com/d', 'noteは便利です。')];
  assert.deepEqual(own, own.map(() => 'says its own name 20 times'), 'alone, with a capital inside a run, and between letters of another script');
  const closed = { shut: true, page: undefined };
  assert.deepEqual(at(toldList([
    [found('https://seller.example.org/1'), found('https://www.reddit.com/r/a/2', closed), found('https://forum.example.org/3'), found('https://closedforum.example.org/forum/4', closed)],
    [found('https://news.example.org/5'), found('https://forum.example.org/3'), found('https://diy.example.org/viewtopic/6')],
  ])), ['forum.example.org/3', 'www.reddit.com/r/a/2', 'diy.example.org/viewtopic/6', 'seller.example.org/1', 'news.example.org/5']);
});

test('who sells something comes last and is named; his advert, and a forum\'s front page, are left out of both lists', () => {
  const found = (url: string, text = 'A method. ', more: Partial<Found> = {}): Found => ({ title: url, url, snippet: '', page: { title: '', description: '', heads: [], text: text.repeat(30), sells: true }, ...more });
  const at = (list: Found[]) => list.map((each) => each.url.replace('https://', ''));
  const seller = found('https://walltool.example.com/blog/a'), advert = found('https://www.postpilot.example/blog', 'Postpilot does it for you. ');
  const plain = found('https://blog.example.net/a', undefined, { page: { title: '', description: '', heads: [], text: 'A method.' } });
  const front = found('https://news.ycombinator.com/show'), told = found('https://news.ycombinator.com/item?id=1'), issue = found('https://github.com/a/b/issues/7');
  assert.deepEqual(at(craftList([seller, advert, front, plain])), ['blog.example.net/a', 'walltool.example.com/blog/a']);
  assert.deepEqual(at(toldList([[seller, advert, front, plain, told, issue]])), ['news.ycombinator.com/item?id=1', 'github.com/a/b/issues/7', 'blog.example.net/a', 'walltool.example.com/blog/a']);
  assert.equal(whoSpeaks(seller), 'its site sells something');
  assert.deepEqual([found('https://docs.walltool.example/a'), found('https://walltool.example/docs/a'), found('https://hbr.org/c', undefined, { known: true }), { ...advert, asked: 'set up Postpilot for a team' }].map(whoSpeaks).filter((who) => who.includes('sells')), [],
    'a manual, a listed place and the thing the question names are no seller\'s page');
  assert.equal(whoSpeaks(found('https://developer.android.example/topic/performance/a', undefined, { page: plain.page })), '', 'a manual\'s "topic" is no forum');
});

test('a hit and its redirects never reach this PC or its network; a search that fails says why', async () => {
  assert.deepEqual(['192.168.1.1', '127.0.0.1', 'localhost', 'nas.local', 'router.lan', '[::1]', 'example.com', 'docs.example.co.uk'].map(publicName), [false, false, false, false, false, false, true, true]);
  const w = web({
    'https://html.duckduckgo.com/*': ddg([['Router', 'http://192.168.1.1/reboot'], ['Moves in', 'https://moves.example/x']]),
    'https://moves.example/x': () => new Response('', { status: 302, headers: { location: 'http://192.168.1.1/reboot' } }),
  });
  const list = textOf(await findToolsWith(w)[0].run({ query: QUERY, wrong: WRONG, public: true }, context()));
  assert.ok(!w.asked.some((url) => url.includes('192.168')), w.asked.join(' '));
  assert.match(list, /Nothing readable/);
  const thin = web({
    'https://html.duckduckgo.com/*': () => new Response('anomaly-modal', { status: 202 }),
    'https://www.bing.com/*': '<li class="b_algo"><h2><a href="https://one.example/a">Recurring wall crack repair: causes</a></h2><p>painting mistakes</p></li>',
    'https://one.example/a': article('Only one'),
  });
  assert.match(textOf(await findToolsWith(thin)[0].run({ query: QUERY, wrong: WRONG, public: true }, context())), /1\. Only one[\s\S]*Missing here: "recurring wall crack[^\n]*" found little \(DuckDuckGo: a bot check[^\n]*may find more/);
  const four = ['one', 'two', 'three', 'four'];
  const many = web({
    'https://html.duckduckgo.com/*': () => new Response('anomaly-modal', { status: 202 }),
    'https://www.bing.com/*': four.map((each) => `<li class="b_algo"><h2><a href="https://${each}.example/a">Recurring wall crack repair: causes ${each}</a></h2><p>painting mistakes</p></li>`).join(''),
    ...Object.fromEntries(four.map((each) => [`https://${each}.example/a`, article(each)])),
  });
  assert.match(textOf(await findToolsWith(many)[0].run({ query: QUERY, wrong: WRONG, public: true }, context())), /\n4\. [\s\S]*Missing here: "recurring wall crack[^\n]*" was answered by a weaker search page \(DuckDuckGo: a bot check/, 'a full list from the second choice says so too');
  const down = await findToolsWith({ ...web({}), fetch: async () => { throw new Error('offline'); } })[0].run({ query: QUERY, wrong: WRONG, public: true }, context());
  assert.equal(down.isError, true);
  assert.match(textOf(down), /^Nobody outside answered: /);
});

test('a name does not tell: fritz.box, a public name for a private address and a redirect to one are neither asked nor listed', async () => {
  const names = {
    'fritz.box': ['192.168.178.1'], '192-168-1-1.nip.io': ['192.168.1.1'], 'localtest.me': ['::1', '127.0.0.1'], 'half.example': ['93.184.216.34', '10.0.0.4'],
    'mapped.example': ['::ffff:192.168.1.1'], 'tailnet.example': ['100.100.1.2'], 'zone.example': ['fe80::1%eth0'], 'none.example': [],
  };
  const w = web({
    'https://html.duckduckgo.com/*': ddg([...Object.keys(names).map((name): [string, string] => [name, `http://${name}/reboot`]), ['Leads in', 'https://leads.example/x'], ['Broken', 'https://']]),
    ...Object.fromEntries(Object.keys(names).map((name) => [`http://${name}/*`, article(name)])),
    'https://leads.example/x': () => new Response('', { status: 302, headers: { location: 'http://fritz.box/reboot' } }),
  }, names);
  const [find, open] = findToolsWith(w);
  const list = textOf(await find.run({ query: QUERY, wrong: WRONG, public: true }, context()));
  assert.deepEqual(w.asked.filter((url) => url.endsWith('/reboot')), []);
  assert.match(list, /Nothing readable/);
  assert.doesNotMatch(list, /reboot|leads\.example/, 'no address into the network at home, not even as one that was not read');
  const opened = await open.run({ id: 'http://fritz.box/reboot' }, context());
  assert.equal(opened.isError, true);
  assert.match(textOf(opened), /fritz\.box is no public site\. This reads the open web only; web\.fetch/);
  assert.deepEqual(w.asked.filter((url) => url.endsWith('/reboot')), []);
  assert.deepEqual(['8.8.8.8', '2606:4700::1111', '172.32.0.1', '172.16.0.1', '169.254.169.254', '0.0.0.0', '224.0.0.1', '::', 'fd00::1', 'router'].map(publicAddress), [true, true, true, false, false, false, false, false, false, false]);
  // an IPv4 address inside an IPv6 one: as an IPv6-only network writes it, 6to4, and the old plain form
  assert.deepEqual(['64:ff9b::808:808', '64:ff9b::c0a8:1', '64:ff9b::7f00:1', '2002:c0a8:1::1', '::192.168.0.1'].map(publicAddress), [true, false, false, false, false]);
  // reserved ranges, and the old translated form; an address some VPN apps give every name stays open
  assert.deepEqual(['192.0.0.1', '::ffff:0:10.0.0.1', '2001:db8::1', '198.18.0.1'].map(publicAddress), [false, false, false, true]);
  await assert.rejects(publicHost('slow.example', () => new Promise(() => undefined), AbortSignal.timeout(20)), 'a name that is looked up for ever ends with the page\'s time');
});

test('a name that answers differently the second time reaches no address inside, neither at once nor by a redirect (3.1.41)', async (t) => {
  let reached = 0;
  const device = http.createServer((_request, response) => { reached++; response.end('switched'); });
  await new Promise<void>((resolve) => device.listen(0, '127.0.0.1', resolve));
  t.after(() => { device.closeAllConnections(); device.close(); });
  const url = `http://turns.example:${(device.address() as AddressInfo).port}/reboot`;
  const turning = (): { asked: string[]; addresses: AddressesOf } => {
    const asked: string[] = [];
    return { asked, addresses: async (host) => { asked.push(host); return asked.filter((each) => each === host).length === 1 ? ['93.184.216.34'] : ['127.0.0.1']; } };
  };
  const real: FetchFn = (to, init) => fetch(to, init);

  // the way is a real one: the connection takes the address this lookup hands over, and nothing else knows the name
  const anywhere = openWebAgent(async () => ['127.0.0.1'], () => true);
  assert.ok(anywhere, 'this Node gives its fetch\'s agent');
  assert.equal(await (await fetch(url, { dispatcher: anywhere } as RequestInit)).text(), 'switched');
  assert.equal(reached, 1);

  const open = (out: { fetch: FetchFn; addresses: AddressesOf }, id: string) => findToolsWith(out)[1].run({ id }, context());
  const straight = turning();
  const first = await open({ fetch: real, addresses: straight.addresses }, url);
  assert.equal(first.isError, true);
  assert.match(textOf(first), /turns\.example is no public site/);
  assert.deepEqual(straight.asked, ['turns.example', 'turns.example'], 'judged before the request, and again by its connection');

  const hop = turning();
  const second = await open({ addresses: hop.addresses, fetch: (to, init) => (to.startsWith('https://leads.example/') ? Promise.resolve(new Response('', { status: 302, headers: { location: url } })) : real(to, init)) }, 'https://leads.example/x');
  assert.match(textOf(second), /turns\.example is no public site/);
  assert.deepEqual(hop.asked, ['leads.example', 'turns.example', 'turns.example']);
  assert.equal(reached, 1, 'the device was not asked');
});

test('a page that does not answer stays with the search page\'s words; a secret in the question reaches no search engine', async () => {
  const w = web({
    'https://html.duckduckgo.com/*': ddg([['Slow blog', 'https://late.example/a'], ['Slow and known', 'https://www.ifixit.com/late']]),
    'https://late.example/a': () => { throw new Error('The operation was aborted due to timeout'); }, 'https://www.ifixit.com/late': () => { throw new Error('ECONNRESET'); },
  });
  const list = textOf(await findToolsWith(w)[0].run({ query: `${QUERY} sk-live-1`, wrong: `${WRONG} sk-live-1`, public: true }, context()));
  assert.match(list, /1\. Slow and known\n {3}https:\/\/www\.ifixit\.com\/late \[a place that knows this field\]\n {3}Snippet of Slow and known\n2\. Slow blog\n {3}https:\/\/late\.example\/a\n {3}Snippet of Slow blog/);
  assert.doesNotMatch(list, /Not read/);
  assert.ok(!w.asked.some((url) => url.includes('sk-live-1')), w.asked.join(' '));
});

test('only a question outside and a page of the web pass the web switch; in Secure mode a closed site is listed but not read', async () => {
  const [find, open] = findToolsWith(web({}));
  const needs = (tool: typeof find, args: Record<string, unknown>) => needsOf(tool, args, { summary: '', reversible: true, external: false }, { agentId: 'ag_a' });
  assert.deepEqual(needs(find, { query: 'price' }), []);
  assert.deepEqual(needs(find, { public: true }), []);
  assert.deepEqual(needs(find, { query: 'price', public: true }), [{ capability: 'web', web: 'search' }]);
  assert.deepEqual(needs(open, { id: 'autark/settings' }), []);
  assert.deepEqual(needs(open, { id: 'https://www.example.com/a' }), [{ capability: 'web', site: 'example.com' }]);
  const w = web({ 'https://html.duckduckgo.com/*': ddg([['Closed', 'https://closed.example/a']]), 'https://closed.example/a': article('Closed page') });
  const security = { current: () => ({ mode: 'secure', web: 'ask', webDomains: [] }), check: () => 'ask' };
  const list = textOf(await findToolsWith(w)[0].run({ query: QUERY, wrong: WRONG, public: true }, context({ security })));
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
  const sells = (href: string) => pageFacts(`<a class="x" href="${href}">Plans</a>`, 'https://blog.seller.example/a').sells;
  assert.deepEqual(['/pricing', 'https://www.seller.example/pricing/', 'https://app.blog.seller.example/checkout?plan=1'].map(sells), [true, true, true]);
  assert.deepEqual(['https://other.example/pricing', '/blog/pricing-a-book', '/a?next=/pricing', '/register'].map(sells), [undefined, undefined, undefined, undefined], 'another site\'s prices, a text about prices and a sign-up say nothing');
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
  const [, open] = findToolsWith(w);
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
  const [, open] = findToolsWith(w);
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
  keepGoodPlace(data, { ...place, topic: '=HYPERLINK("https://x.example")', why: '+1' }, 'r-2', 0);
  assert.match(readFileSync(placesFile(data), 'utf8'), /\t'=HYPERLINK\("https:\/\/x\.example"\)\t'\+1\tr-2\n$/, 'no cell runs as a formula');
});
