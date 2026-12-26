// SINCE, the arithmetic: turns what the sources say into the small files the pages are made of.
// No network and no disk in here, so every rule can be tested with a handful of rows.

export const day = (d) => new Date(d).toISOString().slice(0, 10);

/** The last day of a month. A month without a day counts from here, so nothing is called new that may be known. */
export const monthEnd = (month) => day(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0));

/** The newest `count` months, newest first, this month included. */
export const monthsBack = (today, count) => Array.from({ length: count }, (_, i) =>
  day(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 - i, 1)).slice(0, 7));

export function compare(a, b) {
  const x = String(a).match(/\d+/g) ?? [], y = String(b).match(/\d+/g) ?? [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = Number(x[i] ?? 0) - Number(y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
const highest = (rows, key) => rows.reduce((best, r) => (!best || compare(r[key], best[key]) > 0 ? r : best), null);

/** A finished release: no beta, no canary, no date-stamped nightly. */
export const isStable = (v) => /^v?\d+(\.\d+)*(\.post\d+)?$/.test(v);

/** The release line somebody's code depends on: the major version, for 0.x too (0.140 to 0.141 is no news). */
export const lineOf = (v) => String(v).match(/\d+/)[0];

/** deps.dev's answer for one package -> its finished versions, lowest first. Nothing above the version people get today. */
export function packageVersions(answer) {
  const all = answer.versions ?? [];
  const now = all.find((v) => v.isDefault && isStable(v.versionKey.version))?.versionKey.version;
  return all
    .filter((v) => v.publishedAt && isStable(v.versionKey.version) && (!now || compare(v.versionKey.version, now) <= 0))
    .map((v) => ({ v: v.versionKey.version, date: day(v.publishedAt) }))
    .sort((a, b) => compare(a.v, b.v));
}

/** One product of endoflife.date -> its release lines. */
export function productLines(product, today) {
  return product.releases.filter((r) => r.releaseDate && r.releaseDate <= today).map((r) => ({
    cycle: r.name,
    date: r.releaseDate,
    lts: r.isLts ? r.ltsFrom ?? r.releaseDate : null,
    latest: r.latest?.name ?? r.name,
    latestDate: r.latest?.date ?? r.releaseDate,
    over: r.isEol === true || (!!r.eolFrom && r.eolFrom <= today),
    ended: r.eolFrom && r.eolFrom <= today ? r.eolFrom : null,
  }));
}

/** What changed for one thing between the end of a month and today. `same` when the release line is still the one from then. */
export function change(item, end) {
  if (item.versions) {
    const now = item.versions.at(-1);
    const then = highest(item.versions.filter((x) => x.date <= end), 'v');
    if (now && !then && item.after && item.versions[0].date > end) return { from: item.after, to: now.v, date: item.versions[0].date, first: item.versions[0].v };
    if (!now || !then) return null; // it did not exist yet: nothing the reader could be wrong about
    if (lineOf(now.v) === lineOf(then.v)) return now.v === then.v ? null : { same: true, from: then.v, to: now.v };
    const first = item.versions.find((x) => lineOf(x.v) === lineOf(now.v));
    return first.date > end ? { from: then.v, to: now.v, date: first.date, first: first.v } : null;
  }
  const lts = item.track === 'lts';
  const born = (l) => (lts ? l.lts : l.date);
  const lines = item.lines.filter((l) => born(l));
  const now = highest(lines, 'cycle');
  const then = highest(lines.filter((l) => born(l) <= end), 'cycle');
  if (!now || !then) return null;
  if (now.cycle === then.cycle) return null;
  const word = lts ? ' LTS' : '';
  return { from: then.cycle + word, to: now.cycle + word, date: born(now), latest: now.latest };
}

/**
 * Which lines of one product lost their support after `end`. Only lines that existed by then: nobody relies on a
 * version they never heard of. At most two rows: the newest one that ended, and, if older
 * lines still live beside it (Node.js 25 is over, 24 is not), the newest one below which nothing is supported any more.
 */
export function endings(lines, end, today) {
  const sorted = [...lines].sort((a, b) => compare(b.cycle, a.cycle));
  const fresh = sorted.filter((l) => l.ended && l.date <= end && l.ended > end && l.ended <= today);
  if (!fresh.length) return [];
  const older = (l) => sorted.filter((x) => compare(x.cycle, l.cycle) < 0).every((x) => x.over);
  const row = (l) => ({ cycle: l.cycle, date: l.ended, older: older(l) });
  const first = row(fresh[0]);
  if (first.older) return [first];
  const second = fresh.find((l) => older(l));
  return second ? [first, row(second)] : [first];
}

// Enough for everything we watch: the page itself counts what it has no room for, and it can only count what stands here.
const MAX = { widely: 150, ended: 150, models: 10, more: 6, same: 150, retired: 80, soon: 20 };

/** One month's file. `items` come in the order of the list, the most used first, and keep it. */
export function buildMonth({ month, made, today, items, models, retired, sources }) {
  const end = monthEnd(month);
  const widely = [], same = [], ended = [];
  for (const item of items) {
    const c = item.versions || item.lines ? change(item, end) : null;
    if (c?.same) same.push({ name: item.name, slug: item.slug, to: c.to });
    else if (c) widely.push({ name: item.name, slug: item.slug, ...c });
    for (const e of item.support ? endings(item.support, end, today) : []) ended.push({ name: item.name, slug: item.slug, ...e });
  }
  const fresh = models.filter((m) => m.date > end && m.date <= today);
  const { first, more } = pickModels(fresh);
  const known = retired.filter((m) => m.released <= end).map(({ released, ...m }) => m);
  const soonEnd = day(Date.parse(today) + 90 * 864e5);
  const gone = known.filter((m) => m.date > end && m.date <= today).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const soon = known.filter((m) => m.date > today && m.date <= soonEnd).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    month, made,
    widely: widely.slice(0, MAX.widely),
    ended: ended.slice(0, MAX.ended),
    models: first,
    more, same: same.slice(0, MAX.same), retired: gone.slice(0, MAX.retired), soon: soon.slice(0, MAX.soon),
    sources,
  };
}

// ---- models ----

export const MAKERS = [
  { id: 'anthropic', name: 'Anthropic', only: /^claude-/, take: 3 },
  { id: 'openai', name: 'OpenAI', only: /^(gpt-\d|o\d)/, take: 3 },
  { id: 'google', name: 'Google', only: /^gemini-/, take: 2 },
  { id: 'xai', name: 'xAI', only: /^grok-/, take: 1 },
  { id: 'deepseek', name: 'DeepSeek', only: /^deepseek-/, take: 1 },
  { id: 'meta', name: 'Meta', only: /^(muse|llama)-/, take: 1 },
  { id: 'mistral', name: 'Mistral', only: /^(mistral|magistral|devstral)-/, take: 1 },
  { id: 'alibaba', name: 'Alibaba', only: /^qwen\d/, take: 1 },
  { id: 'moonshotai', name: 'Moonshot AI', only: /^kimi-/, take: 1 },
  { id: 'zai', name: 'Z.ai', only: /^glm-/, take: 1 },
];
// Editions of a model for one trade or one speed, and names that move: true, but no news of their own.
const SIDE = /latest|-\d+b(-|$)|healthcare|legal|image|embed|tts|live|audio|realtime|translate|search|vision|custom|speed|fast|prime|-exp|cyber|omni|character|chat|\d{8}$|-\d{4}-\d{2}-\d{2}$|-(\d{4})$|flashx|:|\/|preview-\d/;

/** models.dev -> the models an agent would name, newest first within each maker. */
export function mainModels(api) {
  return MAKERS.flatMap((maker) => {
    const byName = new Map();
    for (const m of Object.values(api[maker.id]?.models ?? {})) {
      if (!maker.only.test(m.id) || SIDE.test(m.id) || !m.release_date || m.release_date.length !== 10) continue;
      if (!m.tool_call || !m.modalities?.output?.includes('text') || m.modalities.output.length > 1) continue;
      const name = m.name.replace(/\s*\((latest|preview)\)$/i, '');
      if (!byName.has(name)) byName.set(name, { id: m.id, name, maker: maker.name, date: m.release_date, knowledge: m.knowledge ?? null });
    }
    return [...byName.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : compare(b.id, a.id)));
  });
}

/** Up to ten: the newest of each family of the big makers; the others in one line of their own. */
export function pickModels(fresh) {
  const kept = [];
  for (const maker of MAKERS) {
    const seen = new Set();
    let left = maker.take;
    const own = fresh.filter((x) => x.maker === maker.name);
    // An older model whose date moved with the newer one that now answers under its name is no news.
    const words = (m) => m.name.replace(/\b\d{3,4}$/, '').replace(/[\d.]+/g, '#').trim();
    const covered = (m) => own.some((x) => x !== m && x.date === m.date && words(x) === words(m) && compare(x.name, m.name) > 0);
    for (const m of own.filter((x) => !covered(x))) {
      const family = m.id.replace(/[\d.]+/g, '').replace(/-+/g, '-');
      if (seen.has(family) || !left) continue;
      seen.add(family);
      left--;
      kept.push({ name: m.name, maker: m.maker, date: m.date, id: m.id });
    }
  }
  return { first: kept.slice(0, MAX.models), more: kept.slice(MAX.models, MAX.models + MAX.more) };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const two = (n) => String(n).padStart(2, '0');

/** 'October 2026' -> 2026-10, 'May 18, 2026' -> 2026-05-18 */
export function readDate(text) {
  const m = /([A-Z][a-z]{2})[a-z]*\.?\s+(?:(\d{1,2}),?\s+)?(20\d\d)/.exec(text);
  const n = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  return n ? `${m[3]}-${two(n)}${m[2] ? `-${two(m[2])}` : ''}` : null;
}

export const plain = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ');

/** The sentences "Claude Opus 5.6 was trained on data up until October 2026." -> { 'Claude Opus 5.6': '2026-10' } */
export const anthropicCutoffs = (text) => Object.fromEntries([...plain(text)
  .matchAll(/(Claude [A-Z][a-z]+ [\d.]+\d|Claude [A-Z][a-z]+ \d) was trained on data up until ([A-Z][a-z]+ 20\d\d)/g)]
  .map((m) => [m[1], readDate(m[2])]));
export const openaiCutoff = (text) => readDate(/([A-Z][a-z]{2,8} \d{1,2}, 20\d\d) knowledge cutoff/.exec(plain(text))?.[1] ?? '');
/** "The knowledge cutoff date for Gemini 3.8 Flash is March 2026" in Google's model card */
export const googleCutoff = (text) => readDate(/knowledge cut-?off(?: date)? for Gemini [^.]*(?:\.\d[^.]*)* (?:is|was) ([A-Z][a-z]+ 20\d\d)/i.exec(plain(text))?.[1] ?? '');
export const xaiCutoff = (text, name) => {
  const at = new RegExp(`knowledge cut-?off date of ([^.]*${name.replace('.', '\\.')}[^.]*?) is ([A-Z][a-z]+ 20\\d\\d)`).exec(plain(text));
  return at ? readDate(at[2]) : null;
};

const cells = (line) => line.split('|').slice(1, -1).map((c) => c.replace(/<[^>]*>/g, '').trim());
const names = (cell) => [...(cell ?? '').matchAll(/`([a-z][\w.-]+)`/g)].map((m) => m[1]);

/**
 * The makers' own tables of ended models -> Map(id -> { date, use }). Only what they call retired or give a fixed date:
 * "not sooner than October 15, 2026" is no end.
 */
export function anthropicEnds(markdown) {
  const ends = new Map(), use = new Map();
  for (const line of markdown.split('\n').filter((l) => l.startsWith('|'))) {
    const c = cells(line);
    if (/^(Retired|Deprecated)$/.test(c[1]) && !/sooner/i.test(c[3])) ends.set(c[0].replace(/`/g, ''), { date: readDate(c[3]) });
    if (c.length === 3 && readDate(c[0]) && names(c[2]).length) for (const id of names(c[1])) use.set(id, names(c[2])[0]);
  }
  for (const [id, e] of ends) if (use.has(id)) e.use = use.get(id);
  return new Map([...ends].filter(([, e]) => e.date));
}
export function openaiEnds(markdown) {
  const ends = new Map();
  for (const line of markdown.split('\n').filter((l) => l.startsWith('|'))) {
    const c = cells(line), date = readDate(c[0] ?? '');
    if (date?.length !== 10) continue;
    const use = names(c[2] === 'Deprecated' ? c[3] : c[2])[0];
    for (const id of names(c[1])) if (!ends.has(id)) ends.set(id, { date, ...(use && { use }) });
  }
  return ends;
}

/** The file of one thing: its release lines, newest first, and for a package the version of every month. */
export function buildThing(item, months, today) {
  const file = { name: item.name, slug: item.slug, source: item.source };
  if (!item.versions) {
    const lines = [...item.lines ?? item.support].sort((a, b) => compare(b.cycle, a.cycle)).slice(0, 20);
    return { ...file, releases: lines.map(({ cycle, date, latest, latestDate, ended, lts }) => ({ cycle, date, latest, latestDate, ended, ...(lts && { lts }) })) };
  }
  const groups = Object.values(Object.groupBy(item.versions, (x) => lineOf(x.v)));
  const support = new Map((item.support ?? []).map((l) => [lineOf(l.cycle), l]));
  // endoflife.date sometimes counts in finer steps (15.5) than the major version; then its end is not the line's end.
  const coarse = (item.support ?? []).every((l) => /^\d+$/.test(l.cycle));
  return {
    ...file,
    releases: groups.map((g) => ({
      cycle: lineOf(g[0].v), date: g.map((x) => x.date).sort()[0], latest: g.at(-1).v, latestDate: g.at(-1).date,
      ended: coarse ? support.get(lineOf(g[0].v))?.ended ?? null : null,
    })).reverse().slice(0, 12),
    at: Object.fromEntries(months.map((m) => [m, highest(item.versions.filter((x) => x.date <= monthEnd(m) && x.date <= today), 'v')?.v]).filter(([, v]) => v)),
  };
}
