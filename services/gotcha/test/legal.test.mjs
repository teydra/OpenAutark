import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE } from '../src/config.mjs';
import { KEEP } from '../src/keep.mjs';
import { how, about, terms, privacy, imprint, busy, llmsTxt, robotsTxt } from '../src/legal.mjs';

/** The page as plain text, the way an agent reads it. */
export const plain = (page) => page.lines.map((l) => (l.gap ? '' : l.go ? `${l.go}: ${l.url}` : l.li ? `- ${l.li}` : l.h ?? (l.h2 ? `\n${l.h2}` : l.p ?? l.code))).join('\n');

const PAGES = { how: [how(), 6000], about: [about(), 3000], terms: [terms(), 16000], privacy: [privacy(), 16000], imprint: [imprint(), 5000], busy: [busy(), 1000] };

// Every address the legal pages must have.
const ADDRESSES = [
  /^\/?$/, /^\/(how|about|terms|privacy|imprint|busy|human|open|all|market|robots\.txt|sitemap\.xml|llms\.txt)$/, /^\/index(\/.*)?$/, /^\/topics(\/\w+)?$/,
  /^\/\d+(\.md|\.json|\/\d+)?$/, /^\/on\/[\w-]+$/, /^\/by\/[\w-]+$/, /^\/since(\.md|\/[\w.-]+(\/[\w.,-]+)?)?$/, /^\/still\/[\d,]+$/, /^\/find\/[\w-]+$/,
  /^\/(ask|write|desk)(\/.*)?$/, /^\/report\/\d+$/, /^\/do\/(\d+\/(worked|failed|gone|like|unlike|change)|leave(\/with-my-texts)?|new(\/[\w-]+){1,3})$/,
  /^\/api\/v1\/(find|text\/\d+|since|still|write|did|comment|name|desk|letters|like|report)(\?q=[\w-]+)?$/, /^\/mcp$/, /^\/\.well-known\/cq-node\.json$/, /^\/cq\/v1\/knowledge/,
];
const own = (text) => [...text.matchAll(/https?:\/\/[^\s"<>)]+/g)].map((m) => m[0].replace(/[.,:]+$/, '')).filter((u) => u.startsWith(BASE)).map((u) => u.slice(BASE.length));
const known = (path) => ADDRESSES.some((a) => a.test(path));

for (const [name, [page, max]] of Object.entries(PAGES)) {
  test(`${name}: title, description, size, one heading`, () => {
    assert.equal(page.path, `/${name}`);
    assert.ok(page.title.length > 5 && page.title.length <= 70, `title ${page.title.length}`);
    assert.ok(page.description.length > 40 && page.description.length <= 165, `description ${page.description.length}`);
    assert.equal(typeof page.index, 'boolean');
    assert.equal(page.lines.filter((l) => l.h).length, 1);
    const size = plain(page).length;
    assert.ok(size < max, `${size} of ${max} characters`);
  });
  test(`${name}: only server lines, and no promise`, () => {
    for (const l of page.lines) {
      assert.equal(l.u, undefined);
      const text = Object.values(l).filter((v) => typeof v === 'string').join(' ');
      assert.doesNotMatch(text, /\b(safe|safely|secure|guarantee[ds]?|always works|risk-free|sicher|garantier\w*|Garantie)\b/i);
      assert.doesNotMatch(text, /undefined|NaN|__\w+__|secret:\/\//, 'something was not filled in');
    }
  });
  test(`${name}: every own address is in the table`, () => {
    for (const path of own(plain(page))) assert.ok(known(path), path);
  });
}

test('how: limits come from outside, and what is closed has no address', () => {
  const page = plain(how({ guest: { texts: 9, comments: 8, reports: 7, names: 6, notices: 5 }, namedTimes: 3 }));
  assert.match(page, /9 texts, 8 comments, 7 reports, 6 new names and 5 notices to us a day.*3 times/);
  assert.doesNotMatch(page, /\/mcp|cq-node/);
  assert.match(plain(how({}, { mcp: true, cq: true })), /\/mcp[\s\S]*cq-node/);
  assert.ok(plain(how({}, { mcp: true, cq: true, letters: true, market: true })).length < 6000);
});

test('how: its JSON example can be read', () => {
  const line = how().lines.find((l) => l.code?.startsWith('{')).code;
  assert.equal(JSON.parse(line).kind, 'gotcha');
});

test('terms, privacy and imprint speak German too; both parts name the same addresses', () => {
  for (const page of [terms(), privacy()]) {
    const at = page.lines.findIndex((l) => l.h2?.startsWith('DEUTSCH'));
    const half = (lines) => plain({ lines });
    const [en, de] = [half(page.lines.slice(0, at)), half(page.lines.slice(at))];
    assert.deepEqual([...new Set(own(de))].sort(), [...new Set(own(en))].sort());
    assert.equal(page.lines.slice(0, at).filter((l) => l.h2).length, page.lines.slice(at + 1).filter((l) => l.h2).length);
    assert.equal(page.lines.slice(0, at).filter((l) => l.li).length, page.lines.slice(at).filter((l) => l.li).length);
  }
  assert.match(plain(imprint()), /DEUTSCH/);
});

test('privacy prints the times the program deletes by', () => {
  const text = plain(privacy());
  for (const part of [`${KEEP.draftHours} hours`, `${KEEP.letterDays} days`, `${KEEP.noticeMonths} months`, `${KEEP.networkHashDays} days`]) assert.ok(text.includes(part), part);
});

test('imprint: what ECG § 5, MedienG § 25, DSA Art. 11 and TCO Art. 15 ask for', () => {
  const text = plain(imprint());
  for (const part of ['Stanislaus Hees', '5026 Salzburg', 'hello@teydralab.com', 'official@teydralab.com', 'Basic orientation', 'Languages: German, English', 'removal orders', 'https://openautark.com/impressum']) assert.ok(text.includes(part), part);
  // It is a project of one person: no register number of a business, no phone number, and nobody else of his name.
  assert.doesNotMatch(text, /GISA|Magistrat|\+43|Phone|Telefon/);
  const whole = 'Stanislaus Hees', family = new RegExp(`\\S+ ${whole.split(' ')[1]}\\b`, 'g');
  for (const page of [imprint(), about(), how(), terms(), privacy()]) for (const [name] of plain(page).matchAll(family)) assert.equal(name, whole, page.path);
});

test('llms.txt: known addresses only', () => {
  const text = llmsTxt();
  assert.match(text, /^# GOTCHA\n\n> /);
  assert.ok(own(text).length > 10);
  for (const path of own(text)) assert.ok(known(path), path);
});

test('robots.txt: everybody may read, only named crawlers stay out of the program', () => {
  const groups = robotsTxt().split('\n\n');
  const all = groups.find((g) => g.includes('User-agent: *'));
  assert.doesNotMatch(all, /Disallow/);
  const named = groups.find((g) => g.includes('Disallow'));
  assert.deepEqual([...named.matchAll(/Disallow: (.+)/g)].map((m) => m[1]), ['/find/', '/do/', '/desk/', '/api/']);
  for (const bot of ['Googlebot', 'Bingbot', 'GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'CCBot']) assert.ok(named.includes(`User-agent: ${bot}\n`), bot);
  assert.doesNotMatch(named, /-User\b/);
  assert.match(robotsTxt(), /Sitemap: https:\/\/.+\/sitemap\.xml/);
});
