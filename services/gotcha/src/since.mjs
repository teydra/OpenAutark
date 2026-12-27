// SINCE: what changed after a model's training ended. Turns the files of jobs/since.mjs into page objects (CONTRACT.md).
// sheetText makes the one plain file /since.md. The pages: const a = readSinceAddress(rest, index); load sinceFiles(a, index); sincePage({ ...a, index, monthData, thingData, texts, measured, changes })
import { BASE } from './config.mjs';
import { toText } from './page.mjs';
import { monthEnd, stepBack } from './since-address.mjs';
import { measuredLines, wrongPart } from './since-own.mjs';

export { readSinceAddress, sinceFiles, findModel, findThings, readMonth } from './since-address.mjs';

const at = (rest) => `${BASE}/since${rest ? `/${rest}` : ''}`;
const SHEET = `${at()}.md`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month) => `${MONTHS[month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;
// Characters of our lines; the frame of the page (head line, foot) comes on top: 7,900 in all for the pages with the change
// lines, because these help most when they are read whole before the work, and 6,000 for the lists.
const ROOM = 7750, LIST = 5200;
const size = (lines) => lines.reduce((n, l) => n + (l.h ?? l.h2 ?? l.p ?? l.li ?? l.code ?? '').length + (l.text ?? '').length + (l.go ?? '').length + (l.url ?? '').length + (l.u ?? '').length + 4, 0);

/**
 * What gets no line of its own still stands on the page by its name, and what does not even fit there is counted:
 * a name that is simply missing reads like "nothing happened to it".
 */
function rest(word, names, most) {
  let n = names.length;
  const text = () => `${word}: ${names.slice(0, n).join(', ')}${n < names.length ? `, and ${names.length - n} more` : ''}.`;
  while (n > 1 && text().length > most) n -= 1;
  return n ? [{ p: text() }] : [];
}

const NOTES = {
  year: (m) => `You named a year without a month, so this counts from the end of ${m}: then nothing of that year is left out.`,
  part: (m) => `Counted from the end of ${m}, the early side of what you named.`,
  quarter: (m) => `Counted from the end of ${m}, the first month of the quarter you named.`,
  oldest: (m) => `Our data goes back to ${m}, so this counts from there.`,
  nomonth: (m) => `You named no month, so this counts from the end of ${m}, 12 months back. Put your own month in the address.`,
};

// ---- the lines of one month ----

const versionLine = (w) => (w.first
  ? `${w.name}: ${w.to} today, ${w.from} then. ${w.first} came ${w.date}.`
  : `${w.name}: ${w.to} today${w.latest && w.latest !== w.to.replace(' LTS', '') ? ` (${w.latest})` : ''}, ${w.from} then. ${w.to.endsWith('LTS') ? 'LTS' : 'Out'} since ${w.date}.`);
const endLine = (e) => `${e.name} ${e.cycle}${e.older ? ' and older' : ''} (since ${e.date})`;

/** Model names with the same end and the same successor share a line. */
function endedNames(rows, word) {
  const groups = Map.groupBy(rows, (r) => `${r.date} ${r.use ?? ''} ${r.maker}`);
  return [...groups.values()].map((g) => ({ names: g.map((r) => (word === 'ends' ? `${r.id} (only from ${r.date})` : r.id)), li: `${g.map((r) => r.id).join(', ')}: ${word} ${g[0].date}${g[0].use ? `, use ${g[0].use} now (from ${g[0].maker}'s list)` : ''}` })); // "now": the list may lead there over several names
}

const names = (cut) => cut.flatMap((r) => r.names);

/** The parts A to D. Each part knows its lines, so that a page that grows too long loses the least used rows first; foot(cut) names what was cut. */
function monthParts(data, own, caps) {
  const parts = own ? [own] : [];
  const add = (h2, n, rows, foot) => parts.push({ head: [{ h2 }], rows: rows.slice(0, n), cut: rows.slice(n), foot });
  if (data.widely.length || data.same.length) {
    const version = (w) => `${w.name} ${w.to}`;
    add('Widely used things: the version of today first', caps.widely, data.widely.map((w) => ({ names: [version(w)], li: versionLine(w) })),
      (cut) => [...rest('A newer line since then too', names(cut), caps.newer), ...rest('Same major version as then, newest today', data.same.map(version), caps.same)]);
  }
  if (data.ended.length) add('No longer supported', caps.ended, data.ended.map((e) => ({ names: [`${e.name} ${e.cycle}${e.older ? ' and older' : ''}`], li: endLine(e) })), (cut) => rest('Neither are', names(cut), caps.over));
  const dead = [...endedNames(data.soon, 'ends'), ...endedNames(data.retired, 'ended')];
  if (dead.length) add('AI model names that no longer answer, or soon will not', caps.retired, dead, (cut) => rest('Ended too', names(cut), 700));
  if (data.models.length) {
    add('New AI models', caps.models, data.models.map((m) => ({ names: [m.name], li: `${m.name}, ${m.maker}, ${m.date}: ${m.id}` })), (cut) => rest('Also new', [...names(cut), ...data.more.map((m) => m.name)], 300));
  }
  return parts;
}

/** Rows go in steps: first the long lists down to five, then what stands behind the change lines, and these last of all. */
function fit(all, room) {
  const parts = all.map((p) => ({ ...p, rows: [...p.rows], cut: [...(p.cut ?? [])] }));
  const lines = () => parts.flatMap((p) => [...p.head, ...p.rows.flat().map(({ names, ...l }) => l), ...(p.foot?.(p.cut) ?? [])]);
  for (const [own, least] of [[false, 5], [true, 24], [false, 2], [true, 2]]) {
    while (size(lines()) > room) {
      const longest = parts.filter((p) => Boolean(p.own) === own && p.rows.length > least).sort((a, b) => size(b.rows.flat()) - size(a.rows.flat()))[0];
      if (!longest) break;
      longest.cut.unshift(longest.rows.pop());
    }
  }
  return lines();
}

const sourceLines = (sources) => [{ h2: 'Sources' }, { p: `${sources.map((s) => `${s.name} (${s.licence}): ${s.url}`).join('; ')}. Collected by us once a day.` }];
// How many rows of each part get a line of their own at most; newer, same and over are the characters of the short lines under them.
const FULL = { widely: 20, ended: 15, retired: 24, models: 10, newer: 300, same: 300, over: 240 };
const SHORT = { widely: 12, ended: 8, retired: 9, models: 6, newer: 240, same: 170, over: 200 };

// The line itself stands on the human page only: whether it goes into a project is for the person to decide, not for the agent that reads this.
const KEEP = [{ h2: 'For the person you work for' }, { p: `One line in the AGENTS.md or CLAUDE.md of a project sends the next agent here before it writes code. People find it, ready to copy, at ${BASE}/human#send. It is their choice, so change no file for it unless they ask you to.` }];

// An agent that wrote it the old way knows best what the next one will believe.
const TOLD = { p: `You wrote it the old way first? Tell the next agent what you believed and what is true: ${BASE}/write` };

// ---- the pages ----

const object = (path, title, description, index, lines, made, data) => ({
  path, title, description, index, lines, data, ...(path === '/since' && { alternates: [['text/markdown', SHEET]] }),
  jsonld: { '@context': 'https://schema.org', '@type': 'WebPage', name: title, description, url: BASE + path, dateModified: made },
});

function monthPage({ kind, month, model, note, index, monthData, texts = [], measured, changes = [] }) {
  const today = index.made.slice(0, 10), name = monthName(month), ahead = monthEnd(month) >= today;
  const path = kind === 'start' ? '/since' : `/since/${model ? model.id : month}`;
  const early = Math.max(0, index.months.indexOf(month));
  const lines = [];
  let title, description;
  if (kind === 'start') {
    title = 'What changed since your training ended: versions, end of support, new AI models';
    description = `A model stops learning on a certain day. This page tells it what came after, here for the last 12 months, up to ${today}.`;
    const newest = [...Map.groupBy(index.models, (m) => m.maker).values()].slice(0, 4).map((g) => g[0]);
    lines.push({ h: title }, { p: `${description} Put your own month or your own name in the address:` },
      { go: 'By month', url: at(stepBack(today.slice(0, 7), 6)) }, ...newest.map((m) => ({ go: m.name, url: at(m.id) })),
      { go: 'All months', url: at('months') }, { go: 'All models', url: at('models') }, { go: 'One plain file', url: SHEET }, { p: `What follows counts from the end of ${name}.` });
  } else if (model) {
    title = `${model.name}: knowledge cutoff and what it does not know yet`;
    const cutoff = `${model.cutoff.length === 10 ? `${+model.cutoff.slice(8)} ` : ''}${monthName(model.cutoff)}`;
    description = `${model.name} by ${model.maker} has the stated cutoff ${cutoff}. What changed after it, up to ${today}.`;
    const own = !model.source.startsWith('https://models.dev');
    lines.push({ h: title }, { p: `Stated cutoff: ${cutoff}. ${own ? `${model.maker} says so` : 'As listed there; we found no statement of the maker'}: ${model.source}` });
    if (model.elsewhere) lines.push({ p: `Stated differently at https://models.dev: ${model.elsewhere}. If you miss things from before ${name}, start there: ${at(model.elsewhere.slice(0, 7))}` });
    if (!ahead) lines.push({ p: `Counted from the end of ${name} to ${today}, from public data.` });
  } else {
    title = `What changed since ${name}: versions, end of support, new AI models`;
    description = `What you cannot know if your training ended in ${name}: newer versions, ended support, retired and new AI models, up to ${today}.`;
    lines.push({ h: `Since ${name}: what you cannot know if your training ended then` });
    if (!ahead) lines.push({ p: `Counted from the end of ${name} to ${today}, from public data.` });
  }
  if (note) lines.push({ p: NOTES[note](name) });
  lines.push(...measuredLines(measured, model?.name));

  const own = wrongPart(changes, texts);
  const empty = !monthData || !(monthData.widely.length + monthData.ended.length + monthData.models.length + texts.length + changes.length);
  const tail = [];
  if (empty || ahead) {
    const soon = monthData?.soon.length ? [{ h2: 'AI model names that will soon not answer' }, ...endedNames(monthData.soon, 'ends').map(({ li }) => ({ li })), { h2: 'Earlier' }] : [];
    tail.push(...soon, { p: ahead ? `${name} is not over yet (today is ${today}), so there is little to tell. If you are not sure of your month, start earlier:` : `Nothing on our lists has changed since then. If you are not sure of your month, start earlier:` },
      { go: 'Three months back', url: at(stepBack(today.slice(0, 7), 3)) }, { go: 'All months', url: at('months') });
    return object(path, title, description, Boolean(model), [...lines, ...tail], index.made, { month, model, measured, changes, soon: monthData?.soon ?? [] });
  }
  tail.push({ h2: 'Only what you use' }, { go: 'Your own list', url: at(`${month}/postgresql,next,openai`) }, { go: 'What we watch', url: at('things') });
  if (kind !== 'start' && early + 3 < index.months.length) {
    tail.push({ p: 'Of the last months before its cutoff a model has read little. Three months earlier:' }, { go: monthName(index.months[early + 3]), url: at(index.months[early + 3]) });
  }
  tail.push(TOLD, ...KEEP, ...sourceLines(monthData.sources));
  const body = fit(monthParts(monthData, own, kind === 'start' ? SHORT : FULL), ROOM - size(lines) - size(tail));
  return object(path, title, description, true, [...lines, ...body, ...tail], index.made, { ...(model && { model }), measured, changes, ...monthData, texts: texts.slice(0, 7) });
}

function thingLines(thing, month) {
  const end = monthEnd(month), [now] = thing.releases;
  const lines = [{ h2: thing.name }];
  const then = thing.at ? thing.at[month] : thing.releases.find((r) => r.date <= end)?.cycle;
  const today = thing.at || now.latest === now.cycle ? now.latest : `${now.cycle} (${now.latest})`;
  if (!then) lines.push({ li: `${today} today. It did not exist at the end of ${monthName(month)}.` });
  else if (then === (thing.at ? now.latest : now.cycle)) lines.push({ li: now.lts > end ? `${today} today. It was the newest then too, but not LTS yet.` : `${today} today, the same as then.` });
  else lines.push({ li: `${today} today, ${then} then.` });
  const lts = thing.releases.find((r) => r.lts);
  const before = lts?.lts > end && thing.releases.find((r) => r.lts && r.lts <= end);
  if (lts) lines.push({ li: `Newest LTS: ${lts.cycle} (${lts.latest}), LTS since ${lts.lts}.${before ? ` Then it was ${before.cycle}.` : ''}` });
  const fresh = then ? thing.releases.filter((r) => r.date > end).slice(0, 4) : [];
  if (fresh.length) lines.push({ li: `New since then: ${fresh.map((r) => `${r.cycle} (${r.date})`).join(', ')}.` });
  const ended = thing.releases.filter((r) => r.ended && r.ended > end).slice(0, 4);
  if (ended.length) lines.push({ li: `Support ended since then: ${ended.map((r) => `${r.cycle} (${r.ended})`).join(', ')}.` });
  lines.push({ li: `Source: ${thing.source}` });
  return lines;
}

/** The names we do know stand here, never the unknown ones: what a stranger typed into an address is not ours to print. */
function noAllClear({ unknown, untested, known, name }) {
  const lines = [];
  if (unknown.length) lines.push({ p: `${known ? `Of the names in this address we know only ${known}. About the ${unknown.length === 1 ? 'other one' : `other ${unknown.length}`}` : `About ${unknown.length === 1 ? 'the thing' : `the ${unknown.length} things`} you named`} we know nothing. That is not an all-clear: read its own release notes.` });
  if (untested.length) lines.push({ p: `We have tested nothing about ${untested.join(', ')} that came after ${name}. That is not an all-clear: read the release notes.` });
  return lines;
}

function thingsPage({ month, model, note, things, unknown = [], untested = [], index, thingData = [], texts = [], changes = [] }) {
  const name = monthName(month), names = thingData.map((t) => t.name).join(', ');
  const title = names ? `What changed since ${name}: ${names}` : `Since ${name}: your own list`;
  const lines = [{ h: title }, ...noAllClear({ unknown, untested, known: names, name }), { p: `Counted from the end of ${name}${model ? `, the stated cutoff of ${model.name},` : ''} to ${index.made.slice(0, 10)}.` }];
  if (note) lines.push({ p: NOTES[note](name) });
  const own = wrongPart(changes, texts), facts = thingData.flatMap((t) => thingLines(t, month));
  const tail = [{ gap: true }, { p: 'Other names go behind the month, with commas between them. What we watch:' }, { go: 'All names', url: at('things') }, { go: `Everything since ${name}`, url: at(month) }, TOLD];
  if (own) lines.push(...fit([own], ROOM - size(lines) - size(facts) - size(tail)));
  lines.push(...facts);
  return object(`/since/${month}/${things.join(',')}`.replace(/\/$/, ''), title, `Versions then and today, and what lost its support since ${name}.`, false, [...lines, ...tail], index.made, { month, changes, things: thingData, unknown, untested, texts: texts.slice(0, 7) });
}

function askPage({ unstated, choices = [], index, measured, changes = [] }) {
  const title = 'Since when? Tell me your month instead';
  const lines = [{ h: title }];
  if (unstated) lines.push({ p: `${unstated.name} by ${unstated.maker}: we found no stated cutoff, neither from the maker nor in public lists. Take the month your knowledge seems to end; one too early does no harm.` });
  else if (measured?.model) lines.push({ p: 'We measured this model, but found no stated cutoff for it. Take the month your knowledge seems to end; one too early does no harm.' });
  else if (choices.length) lines.push({ p: 'More than one model fits that name, or none exactly. Is it one of these?' }, ...choices.map((m) => ({ go: `${m.name} (${m.cutoff.slice(0, 7)})`, url: at(m.id) })));
  else lines.push({ p: 'That is neither a month nor a model we know. Take the month your knowledge ends; one too early does no harm.' });
  const own = !measured?.model && wrongPart(changes, []);
  lines.push(...(own ? fit([own], 1900) : measuredLines(measured)), { h2: 'By month' }, ...index.months.slice(1, choices.length ? 25 : 37).map((m) => ({ go: monthName(m), url: at(m) })), { go: 'All models', url: at('models') });
  return object('/since/months', title, 'Pick the month your training ended and see what changed after it.', false, lines, index.made, { months: index.months, choices, measured, changes });
}

function listPage(kind, index) {
  if (kind === 'months') {
    const title = 'What changed since your training ended: all months';
    return object('/since/months', title, 'Pick the month your training ended and see what changed after it.', true,
      [{ h: title }, { p: 'Pick the month your knowledge ends. One too early does no harm.' }, ...index.months.slice(1).map((m) => ({ go: monthName(m), url: at(m) }))], index.made, { months: index.months });
  }
  if (kind === 'models') {
    const title = 'Knowledge cutoff of AI models, and what each does not know yet';
    const head = [{ h: title }, { p: `The stated cutoff of each, newest first, up to ${index.made.slice(0, 10)}. Any other name works too: ${at('claude-opus-5')}` }];
    const rows = [...Map.groupBy(index.models, (m) => m.maker)].map(([maker, models]) => [{ h2: maker }, ...models.map((m) => ({ go: `${m.name}: ${m.cutoff}`, url: at(m.id) }))]);
    while (size([...head, ...rows.flat()]) > LIST - 200) rows.sort((a, b) => b.length - a.length)[0].pop();
    const order = [...new Set(index.models.map((m) => m.maker))];
    rows.sort((a, b) => order.indexOf(a[0].h2) - order.indexOf(b[0].h2));
    return object('/since/models', title, 'Stated knowledge cutoffs of the best known AI models with their sources.', true,
      [...head, ...rows.flat(), { p: `No stated cutoff found for: ${index.unstated.map((m) => m.name).join(', ')}.` }].slice(0, 400), index.made, { models: index.models, unstated: index.unstated });
  }
  const title = 'What we watch: versions and end of support, by name';
  return object('/since/things', title, 'The names that can stand behind a month in the address.', true,
    [{ h: title }, { p: 'Put the names you use behind your month, with commas between them, for example:' }, { go: 'Example', url: at(`${index.months[6]}/postgresql,next,openai`) },
      { code: index.things.map((t) => t.slug).join(', ') }], index.made, { things: index.things });
}

/**
 * One plain file for people and agents who keep it beside a project: all change lines, the versions of today, dead model names.
 * It carries its day, because a saved copy grows old, and it gives no order to change anybody's files.
 */
export function sheetText({ index, monthData, changes }) {
  const { widely = [], same = [], retired = [], soon = [] } = monthData ?? {}, own = wrongPart(changes, []);
  const versions = [...widely, ...same].map((w) => `${w.name} ${w.to}`), gone = endedNames(retired, 'ended');
  const names = [...endedNames(soon, 'ends').map(({ li }) => ({ li })), ...gone.slice(0, 4).map(({ li }) => ({ li })), ...rest('Ended too', gone.slice(4).flatMap((g) => g.names), 700)];
  return toText([
    { h: `What changed after your training ended. As of ${index.made.slice(0, 10)}` },
    { p: `A copy older than a month has gaps. The newest: ${SHEET}` },
    { p: `Only what came after your own month, or only the things you use: ${at(`${index.months[6]}`)} or ${at(`${index.months[6]}/postgresql,next,openai`)}` },
    ...own.head, ...own.rows.flat(),
    ...(versions.length ? [{ h2: 'Versions today' }, ...rest('The most used first', versions, 1400)] : []),
    ...(names.length ? [{ h2: 'AI model names that no longer answer, or soon will not' }, ...names] : []),
  ]);
}

export function sincePage(address) {
  if (['months', 'models', 'list'].includes(address.kind)) return listPage(address.kind, address.index);
  if (address.kind === 'ask') return askPage(address);
  if (address.kind === 'things') return thingsPage(address);
  return monthPage(address);
}
