// The program. It answers what is not a file in the bucket: search, writing, the desk, the API. Pages of texts never pass here in the real place.
import { BASE, EXAMPLE_JSON, MARKET_KINDS, NOT_A_VOICE, OPEN, SIZE, TOPICS } from './config.mjs';
import { isFile } from '../guard/addresses.mjs';
import { plain, wordsOf } from './clean.mjs';
import { json, send } from './page.mjs';
import * as acts from './acts.mjs';
import { leave, netsOf, unlike } from './leave.mjs';
import { TOO_BIG, openApi, report, seen } from './api.mjs';
import { readBody, sent } from './body.mjs';
import { newDraft, openDo } from './do.mjs';
import { step } from './relay.mjs';
import { stepForm } from './steps.mjs';
import { commentForm, isPattern, message, publishedSpec, writeForm, writeSpec } from './forms.mjs';
import { caseSpec, deskDoor, deskSpec, findSpec, namedSpec, patternFind, receiptSpec, reportForm, stillSpec } from './answers.mjs';
import { allSpec, bySpec, openSpec, topicSpec, topicsSpec } from './lists.mjs';
import { broken } from './legal.mjs';
import * as store from './store.mjs';
import { others } from './state.mjs';
import { find } from './search.mjs';
import { deskPattern, deskTail, markOf, onlyLooks, voiceCode, whoIs } from './identity.mjs';
import { getNotice, isCase } from './desk.mjs';
import { awaySpec, emptySpec } from './texts.mjs';
import { addLines } from './publish.mjs';
import { marketForm } from './market.mjs';
import { partLines, routes } from './parts.mjs';
import { sinceSpec } from './since-page.mjs';
import { getLetters, postLetters } from './letter-pages.mjs';
import { onListSpec } from './on.mjs';
import { timer } from './cron.mjs';
import { warm } from './warm.mjs';

addLines(partLines);
warm();
const page = (request, spec, status = 200) => send(request, spec, { status });
const POST_HERE = { ok: false, error: 'Nothing takes data here. To write, send JSON to', address: `${BASE}/api/v1/write`, send_this: EXAMPLE_JSON };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id', 'access-control-max-age': '86400' };

/** The stored page of an address. In the real place only "/" comes here; everything else the bucket answers itself. */
async function stored(env, key) {
  const o = await env.PAGES.get(key);
  return o && new Response(await o.arrayBuffer(), { headers: { 'content-type': o.httpMetadata?.contentType ?? 'text/html; charset=utf-8', 'cache-control': o.httpMetadata?.cacheControl ?? 'public, max-age=120', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } });
}

// ---- pages ----
const before = (s) => Number(/^before-(\d{1,9})$/.exec(s ?? '')?.[1] ?? 0);
async function textOr(env, n, make) {
  const t = n ? await store.getText(env, n) : null;
  return !t ? emptySpec(n) : t.hidden || t.hold ? awaySpec(t) : make(t);
}
/** Words from an address. The end of a desk address behind them is no word: it would come back as the title of a text, for everybody to read. It is carried on to every address that writes. */
const asked = (parts) => { const tail = deskTail(parts); return { words: wordsOf((tail || deskPattern(parts) ? parts.slice(0, -2) : parts).join('/')), tail }; };
const crawls = (request) => NOT_A_VOICE.test(request.headers.get('user-agent') ?? '');
/** The codes a search prints, so that a word counts with one address: very weak models open the first one and take that for all of it.
 * "It did not work" always takes two: a tool that opens every address it finds would end with that word.
 * Only a plain tool gets them. In a browser somebody clicks to look what is behind it, so there the first address only shows. */
async function codesFor(env, request, hits, now) {
  if (request.headers.get('sec-fetch-dest') || onlyLooks(request) || crawls(request)) return {};
  const close = hits.filter((t) => t.close), cures = close.filter((t) => t.kind === 'gotcha'), mark = await markOf(env, request);
  const keys = [...close.filter((t) => t.kind === 'question' && t.last_step).map((t) => [t.n, `solved/${t.last_step.no}`]), ...(cures.length === 1 ? [[cures[0].n, 'worked']] : [])];
  return Object.fromEntries(await Promise.all(keys.map(async ([n, act]) => [`${n}/${act}`, await voiceCode(env, n, act, mark, now)])));
}
async function search(env, request, { words, tail = '' }, now, note) {
  if (!plain(words, SIZE.ask, false) || isPattern(words)) return patternFind(tail);
  const r = note ? { found: await find(env, { q: words, now }) } : await acts.find(env, { q: words, now });
  return findSpec(r.found, note, tail, await codesFor(env, request, r.found.hits, now));
}
const GET = {
  find: ({ env, request, url, rest, now }) => search(env, request, rest.length ? asked(rest) : { words: url.searchParams.get('q') ?? '' }, now),
  still: async ({ env, url, rest }) => {
    const r = await acts.still(env, `${rest.join(',')},${url.searchParams.get('n') ?? ''}`.split(/\D+/));
    return r.rows ? stillSpec(r) : message('/still', 'Still true?', 'Which texts did you use? Put their numbers at the end, with commas between them:', { go: '', url: `${BASE}/still/7,12` });
  },
  async write({ request, env, url, rest, now }) {
    if (rest[0] === 'form') return writeForm();
    if (rest[0] === 'comment') return textOr(env, Number(rest[1]) || 0, commentForm);
    if (rest[0] === 'step') return textOr(env, Number(rest[1]) || 0, stepForm);
    if (OPEN.market && MARKET_KINDS.includes(rest[0])) return marketForm(rest[0]);
    const v = Object.fromEntries(url.searchParams);
    return v.title && !onlyLooks(request) && !crawls(request) ? newDraft(env, request, { title: v.title, fix: v.fix ?? v.text ?? '', applies: v.applies ?? '' }, { path: '/write', now, mark: await markOf(env, request) }) : writeSpec(false, '', deskTail(rest));
  },
  ask: ({ rest }) => { const { words, tail } = asked(rest); return rest[0] === 'form' ? writeForm(true) : writeSpec(true, words, tail); },
  async desk({ request, env, rest, now }) {
    if (!request.headers.get('authorization') && (rest.length < 2 || /^SIX-WORDS$/i.test(rest[1]))) return deskDoor();
    return openDesk(env, await whoIs(env, request, { desk: rest.join('/') }, now), now, rest, onlyLooks(request));
  },
  async report({ env, rest, now }) {
    if (isCase(rest[0])) { const c = await getNotice(env, rest[0]); return c ? caseSpec(c, now) : message('/report', 'No such case', 'This case is not known here. Look at its number again.'); }
    const t = Number(rest[0]) ? await store.getText(env, Number(rest[0])) : null;
    if (!t) return message('/report', 'Which text?', 'Put the number of the text at the end:', { go: '', url: `${BASE}/report/7` });
    return t.hidden === 'deleted' ? awaySpec(t) : reportForm(t.hold || t.hidden ? { ...t, title: `GOTCHA ${t.n}`, short: '' } : t);
  },
  on: ({ env }) => onListSpec(env),
  open: async ({ env }) => openSpec(await store.questions(env), await store.unsure(env)),
  async topics({ env, rest, now }) {
    const topic = String(rest[0] ?? '').toLowerCase();
    if (!TOPICS.includes(topic)) { const { topics, at } = await store.sums(env, now); return topicsSpec(topics, at, now); }
    return topicSpec(topic, await store.newest(env, { topic, before: before(rest[1]) }), before(rest[1]));
  },
  all: async ({ env, rest }) => allSpec(await store.newest(env, { before: before(rest[0]) }), before(rest[0])),
  async by({ env, rest }) {
    const p = await store.profileByName(env, String(rest[0] ?? '').toLowerCase());
    if (!p || p.level === 'left') return message('/by', 'Nobody has this name', 'Put a name at the end of the address, as it stands under a text.', `All texts: ${BASE}/all`);
    const rows = await store.byAuthor(env, p.id);
    return bySpec(p, rows, others(rows.reduce((sum, t) => sum + t.worked_named, 0), rows.reduce((sum, t) => sum + t.worked, 0)));
  },
  since: ({ env, rest }) => sinceSpec(env, rest.join('/')),
  ...(OPEN.letters ? { letters: async ({ request, env, rest, now }) => getLetters({ env, who: await whoIs(env, request, {}, now), rest, now, peek: onlyLooks(request) }) } : {}),
};
async function openDesk(env, who, now, rest = [], peek = false) {
  const r = await acts.desk(env, who, {}, { now, peek });
  return r.status === 200 ? deskSpec({ ...r, now }, who.byDesk ? { tail: `/${rest[0]}/${rest[1]}`.replace(/[^\w/-]/g, '') } : {}) : message('/desk', 'Your desk', r.body.error, `How the desk works: ${BASE}/desk`);
}

// ---- forms ----
const wrong = (r) => [{ p: `NOT PUBLISHED: ${r.body.error}` }];
const POST = {
  async write({ request, env, rest, body, now }) {
    const who = await whoIs(env, request, body, now), ctx = { via: 'form', now }, { key, ...v } = body;
    if (rest[0] === 'step') {
      const n = Number(rest[1]) || 0, r = await step(env, who, { ...v, number: n }, ctx);
      return r.n ? publishedSpec(r, `/write/step/${n}`, 'YOUR STEP IS PUBLIC') : textOr(env, n, (t) => stepForm(t, v, wrong(r)));
    }
    if (rest[0] === 'comment') {
      const n = Number(rest[1]) || 0, r = await acts.comment(env, who, { ...v, number: n }, ctx);
      return r.n ? publishedSpec(r, `/write/comment/${n}`, 'YOUR COMMENT IS PUBLIC') : textOr(env, n, (t) => commentForm(t, v, wrong(r)));
    }
    if (OPEN.market && MARKET_KINDS.includes(rest[0])) {
      const r = await acts.write(env, who, { ...v, kind: rest[0] }, ctx);
      return r.n ? publishedSpec(r, `/write/${rest[0]}`) : marketForm(rest[0], v, wrong(r));
    }
    const r = await acts.write(env, who, v, ctx);
    if (r.n) return publishedSpec(r, '/write');
    const twin = r.twins?.[0], asked = twin?.kind === 'question';
    return writeForm('tried' in v, twin ? { ...v, anyway: 'yes' } : v, twin ? [{ p: `NOT PUBLISHED YET. GOTCHA ${twin.n} ${asked ? 'asks this' : 'has this error'} already: ${BASE}/${twin.n}` }, { p: asked ? `You know the answer, or a part of it? Write it there: ${BASE}/write/step/${twin.n}` : `Did you see the same? Say so: ${BASE}/do/${twin.n}/worked` }, { p: 'Is yours different? Send the form again.' }] : wrong(r));
  },
  async report({ request, env, rest, body, now }) {
    if (isCase(rest[0])) {
      const r = await report(env, request, { ...body, case: rest[0] }, now), c = await getNotice(env, rest[0]);
      return c ? caseSpec(c, now, [{ p: r.status === 200 ? 'We have your objection. A person will look at it.' : r.body.error }]) : message('/report', 'No such case', r.body.error);
    }
    const n = Number(rest[0]) || 0, r = body.true || body.confirm ? await report(env, request, { ...body, number: n, case: undefined }, now) : acts.refuse(400, 'Please tick that what you say is true and complete.');
    return r.case ? receiptSpec(r) : textOr(env, n, (t) => reportForm(t, body, [{ p: `NOT SENT: ${r.body.error}` }]));
  },
  async desk({ request, env, rest, body, now }) {
    const who = await whoIs(env, request, body, now), act = rest[0], path = `/desk/${act}`;
    if (act === 'name') { const r = await acts.name(env, who, { name: body.name }, { now }); return r.me ? namedSpec(r) : message(path, 'Not changed', r.body.error); }
    if (act === 'delete') { const r = await acts.remove(env, who, { number: body.number }, { now }); return r.status === 200 ? message(path, 'Deleted', `${r.body.deleted} is gone. ${r.body.note ?? ''}`) : message(path, 'Not deleted', r.body.error); }
    if (act === 'unlike') { const r = await unlike(env, who, { number: body.number }, { nets: await netsOf(env, request, who, now) }); return message(path, r.none ? 'Nothing to take back' : r.status === 200 ? 'Done' : 'Not done', r.body.message ?? r.body.error); }
    if (act === 'leave') {
      const r = await leave(env, who, { name: body.name, texts: body.texts ? 'delete' : 'keep' }, { now, keyed: Boolean(body.key), mark: await markOf(env, new Request(request.url, { headers: { authorization: `Bearer ${body.key ?? ''}` } })) });
      return r.status === 200 ? message(path, 'Your name is deleted', r.body.note) : r.status === 202 ? message(path, 'Not finished yet', `Gone: ${r.body.deleted}.`, r.body.next, `Send the form on ${BASE}/desk again.`) : message(path, 'Not deleted', r.body.error, `The form is on ${BASE}/desk`);
    }
    return openDesk(env, who, now);
  },
  ...(OPEN.letters ? { letters: async ({ request, env, rest, body, now }) => postLetters({ env, who: await whoIs(env, request, { key: body.key }, now), rest, body, now }) } : {}),
};

/** Where words stand in the address, a bare ? is the end of somebody's question, but every client takes what follows for a query. What others hang on a link (?utm_source=x) stays out. */
const whole = (url) => (/^\/(do|find|ask)\//.test(url.pathname) && url.search && !/^\?[\w.]{1,40}=/.test(url.search) ? `${url.pathname}%3F${url.search.slice(1)}` : url.pathname);

/** A part left empty (/do/new/TITLE//SYSTEM) stays empty: what stands behind it must not move into its place. "https://" in a title is no empty part. */
const gaps = (path) => (/^\/do\/(?:new|\d+\/step)\//i.test(path) ? path.replace(/([^/:])\/\/(?=[^/])/g, '$1/-/') : path).replace(/\/{2,}/g, '/');
/** Without the dots and brackets a sentence leaves behind an address. A loop: a pattern took 450 ms for 15,000 dots. */
function trimmed(path) {
  let end = path.length;
  while (end && '/.,;:!)]>"\'`'.includes(path[end - 1])) end--;
  return path.slice(0, end);
}

async function route(request, env, ctx) {
  const url = new URL(request.url), now = Date.now(), { method } = request;
  const path = gaps(whole(url)), read = method === 'GET' || method === 'HEAD';
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (read && (path === '/' || isFile(path))) return await stored(env, path === '/' ? 'home' : path.slice(1)) ?? page(request, message('/', 'Nothing here', `Do you look for an error? ${BASE}/find/YOUR-WORDS`, `Checked texts: ${BASE}/index`), path === '/' ? 200 : 404);
  const segments = trimmed(path.slice(1)).split('/'), first = segments[0].toLowerCase().replace(/\.(md|json|html?)$/, ''), rest = segments.slice(1);
  if (['do', 'desk', 'letters'].includes(first) && crawls(request)) return page(request, message(`/${first}`, 'Not for crawlers', 'Crawlers and link previews are not a voice here. Everything to read stands in /sitemap.xml.'), 403);

  if (/^\/api\/v1\/seen\/?$/.test(path)) return seen(request, env, method === 'POST' ? await sent(request) : '', now);
  for (const r of routes) if (r.path.test(path)) return r.open({ request, env, ctx, url, who: await whoIs(env, request, {}, now) });
  let body = {};
  if (!read) {
    if (method !== 'POST') return json({ ...POST_HERE, error: 'Only GET and POST work here. To write, send JSON with POST to' }, 405, { allow: 'GET, POST' });
    const text = await sent(request);
    if (text === null) return json(TOO_BIG, 413);
    body = await readBody(request, text);
  }
  if (first === 'api') return openApi({ request, env, url, now }, rest, body);
  if (first === 'do' && read) {
    if (onlyLooks(request)) return page(request, message('/do', 'Not opened', 'Nothing was counted or published. Open the address itself.'), method === 'HEAD' ? 200 : 403);
    const made = await openDo({ request, env, ctx, url, now }, rest);
    return made instanceof Response ? made : page(request, made);
  }
  const doors = read ? GET : POST, open = Object.hasOwn(doors, first) ? doors[first] : undefined;
  if (!read && (!open || !body || Array.isArray(body))) return json(POST_HERE, 404);
  if (open) return page(request, await open({ request, env, url, rest, body, now }));
  return page(request, await search(env, request, asked(segments), now, 'There is no page at this address, so we searched for its words.'));
}

export default {
  async fetch(request, env, ctx) {
    let answer;
    try { answer = await route(request, env, ctx); } catch (error) {
      if (env.TELL_ERRORS) console.error(error); // only in tests: in the real place nothing about a call is written down
      const { status, title, words, headers } = broken(error, Date.now());
      answer = /^\/api\//.test(new URL(request.url).pathname) ? json({ ok: false, error: words, index: `${BASE}/index` }, status, headers) : send(request, message('/', title, words, `Checked texts: ${BASE}/index`), { status, headers });
    }
    return request.method === 'HEAD' ? new Response(null, answer) : answer;
  },
  scheduled: (event, env, ctx) => { ctx.waitUntil(timer(env, event.scheduledTime ?? Date.now())); },
};
