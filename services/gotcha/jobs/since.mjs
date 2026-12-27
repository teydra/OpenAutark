// SINCE, the daily job: reads the public sources and writes the files behind /since.
// Usage: node jobs/since.mjs --out <folder>
// It writes only after everything was read and checked. If a source is down or changed its form it stops with an error
// and leaves the files of the day before as they are: an old true page is better than a new empty one.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MAKERS, anthropicCutoffs, anthropicEnds, buildMonth, buildThing, day, googleCutoff, lineOf, mainModels, monthsBack,
  openaiCutoff, openaiEnds, packageVersions, productLines, xaiCutoff,
} from './since-build.mjs';

const MONTHS = 36;
const SOURCES = [
  { name: 'endoflife.date', licence: 'MIT', url: 'https://endoflife.date' },
  { name: 'models.dev', licence: 'MIT', url: 'https://models.dev' },
  { name: 'deps.dev', licence: 'CC BY 4.0', url: 'https://deps.dev' },
  { name: 'OpenAI on ended models', licence: 'their statement', url: 'https://developers.openai.com/api/docs/deprecations' },
  { name: 'Anthropic on ended models', licence: 'their statement', url: 'https://platform.claude.com/docs/en/about-claude/model-deprecations' },
];
const CUTOFF_PAGES = {
  Anthropic: 'https://support.claude.com/en/articles/8114494-how-up-to-date-is-claude-s-training-data',
  OpenAI: 'https://developers.openai.com/api/docs/models/',
  Google: 'https://deepmind.google/models/model-cards/',
  xAI: 'https://docs.x.ai/docs/models',
};
const MODELS_DEV = 'https://models.dev';

function insist(ok, message) {
  if (!ok) throw new Error(`SINCE stops, nothing was written: ${message}`);
}

async function read(url, { tries = 3, missing = false } = {}) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'gotcha-since (+https://gotcha.openautark.com/how)' }, signal: AbortSignal.timeout(60_000) });
      if (missing && r.status === 404) return null;
      if (r.ok) return await r.text();
      throw new Error(`answered ${r.status}`);
    } catch (error) {
      if (i >= tries) throw new Error(`SINCE stops, nothing was written: ${url} ${error.message}`);
      await new Promise((go) => setTimeout(go, 1500 * i));
    }
  }
}
const readJson = async (url) => JSON.parse(await read(url));

/** A few at a time: polite to the sources, and little memory. */
async function each(list, width, work) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < list.length) { const i = next++; out[i] = await work(list[i], i); }
  }));
  return out;
}

async function readThings(list, today) {
  const eol = await readJson('https://endoflife.date/api/v1/products/full');
  insist(Array.isArray(eol.result) && eol.result.length > 400, 'endoflife.date changed its form or shrank');
  const products = new Map(eol.result.map((p) => [p.name, p]));
  const newest = eol.result.flatMap((p) => p.releases.map((r) => r.releaseDate)).filter((d) => d && d <= today).sort().at(-1);
  insist(newest && Date.parse(today) - Date.parse(newest) < 21 * 864e5, `endoflife.date has nothing newer than ${newest}`);

  const items = await each(list, 6, async (t) => {
    const item = { name: t.name, slug: t.slug, track: t.track, after: t.after, also: t.also ?? [] };
    if (t.eol) {
      insist(products.has(t.eol), `endoflife.date no longer has "${t.eol}"`);
      const lines = productLines(products.get(t.eol), today);
      insist(lines.length, `no release of "${t.eol}" has a date`);
      if (t.ended !== false) item.support = lines;
      if (!t.npm && !t.pypi) Object.assign(item, { lines, source: `https://endoflife.date/${t.eol}` });
    }
    const system = t.npm ? 'npm' : t.pypi ? 'pypi' : null;
    if (system) {
      const name = t.npm ?? t.pypi;
      item.versions = packageVersions(await readJson(`https://api.deps.dev/v3/systems/${system}/packages/${encodeURIComponent(name)}`));
      insist(item.versions.length, `deps.dev has no finished version of ${system} ${name}`);
      item.source = `https://deps.dev/${system}/${encodeURIComponent(name)}`;
    }
    return item;
  });
  await checkAgainstRegistries(list, items);
  return { items, products };
}

/** The sample: what deps.dev calls the newest must be the major version that the registries hand out right now. */
async function checkAgainstRegistries(list, items) {
  for (const slug of ['react', 'next', 'typescript', 'openai-python', 'pydantic']) {
    const t = list.find((x) => x.slug === slug);
    insist(t, `the well-known "${slug}" is missing in the list`);
    const ours = items.find((x) => x.slug === slug).versions.at(-1).v;
    const theirs = t.npm
      ? (await readJson(`https://registry.npmjs.org/-/package/${t.npm}/dist-tags`)).latest
      : (await readJson(`https://pypi.org/pypi/${t.pypi}/json`)).info.version;
    insist(lineOf(ours) === lineOf(theirs), `${slug}: deps.dev says ${ours}, the registry says ${theirs}`);
  }
  for (const slug of ['nodejs', 'python', 'postgresql']) {
    const lines = items.find((x) => x.slug === slug)?.lines;
    insist(lines?.length > 5 && lines.some((l) => l.ended), `the well-known "${slug}" lost its release lines`);
  }
}

async function readModels(today) {
  const api = await readJson('https://models.dev/api.json');
  const all = mainModels(api).filter((m) => m.date <= today);
  for (const maker of MAKERS.slice(0, 3)) {
    const own = all.filter((m) => m.maker === maker.name);
    insist(own.length >= 5 && own.some((m) => m.knowledge), `models.dev changed its form: ${maker.name} has ${own.length} models`);
  }
  insist(Date.parse(today) - Date.parse(all.map((m) => m.date).sort().at(-1)) < 90 * 864e5, 'models.dev has no model of the last 90 days');

  // The maker's own statement goes first; models.dev fills in where a maker says nothing.
  const claude = anthropicCutoffs(await read(CUTOFF_PAGES.Anthropic));
  insist(Object.keys(claude).length >= 5, 'the page of Anthropic with the training dates changed its form');
  const grok = await read(CUTOFF_PAGES.xAI);
  const known = all.filter((m, i) => {
    const place = all.slice(0, i).filter((x) => x.maker === m.maker).length;
    return m.knowledge ? place < 40 : place < 3;
  });
  let openai = 0;
  const models = await each(known, 4, async (m) => {
    let cutoff = null, source = null;
    if (m.maker === 'Anthropic') [cutoff, source] = [claude[m.name], CUTOFF_PAGES.Anthropic];
    if (m.maker === 'OpenAI') {
      const text = await read(`${CUTOFF_PAGES.OpenAI}${m.id}.md`, { missing: true });
      [cutoff, source] = [text && openaiCutoff(text), `${CUTOFF_PAGES.OpenAI}${m.id}`];
      if (cutoff) openai++;
    }
    if (m.maker === 'Google') {
      const card = `${CUTOFF_PAGES.Google}${m.id.replace('-preview', '').replaceAll('.', '-')}/`;
      const text = await read(card, { missing: true });
      [cutoff, source] = [text && googleCutoff(text), card];
    }
    if (m.maker === 'xAI') [cutoff, source] = [xaiCutoff(grok, m.name), CUTOFF_PAGES.xAI];
    const row = { id: m.id, name: m.name, maker: m.maker, cutoff: cutoff || m.knowledge, source: cutoff ? source : m.knowledge ? MODELS_DEV : null, released: m.date };
    if (cutoff && m.knowledge && m.knowledge.slice(0, 7) !== cutoff.slice(0, 7)) row.elsewhere = m.knowledge;
    return row;
  });
  insist(openai >= 3, 'the model pages of OpenAI changed their form');
  return { all, models: models.filter((m) => m.cutoff), unstated: models.filter((m) => !m.cutoff).map(({ id, name, maker }) => ({ id, name, maker })) };
}

/**
 * Names of models that no longer answer, or soon will not: whoever learned them still writes them into programs.
 * The makers' own tables decide. endoflife.date only gives the list and the day each came out: it also writes down
 * "not sooner than" dates as if the model had ended.
 */
async function readRetired(products, today) {
  const out = [];
  for (const [id, maker, url, parse] of [
    ['openai-api-models', 'OpenAI', SOURCES[3].url, openaiEnds],
    ['claude', 'Anthropic', SOURCES[4].url, anthropicEnds],
  ]) {
    insist(products.has(id), `endoflife.date no longer has "${id}"`);
    const ends = parse(await read(`${url}.md`));
    insist(ends.size >= 8, `the page of ${maker} with the ended models changed its form`);
    // A successor that has ended itself helps nobody: follow the table to one that answers.
    const alive = (name, steps = 5) => (name && ends.get(name)?.date <= today ? (steps ? alive(ends.get(name).use, steps - 1) : undefined) : name);
    for (const e of ends.values()) { const use = alive(e.use); if (use) e.use = use; else delete e.use; }
    for (const r of products.get(id).releases) {
      const end = ends.get(r.name);
      if (end && !/image|tts|audio|realtime|transcribe|whisper|live|sora|moderation|chat-latest|research|babbage|davinci/.test(r.name)) out.push({ id: r.name, maker, ...end, released: r.releaseDate });
    }
  }
  return out;
}

export async function run(out, now = new Date()) {
  const today = day(now), made = now.toISOString().slice(0, 16) + 'Z';
  const list = JSON.parse(await readFile(new URL('./since-list.json', import.meta.url), 'utf8')).things;
  insist(new Set(list.map((t) => t.slug)).size === list.length, 'a slug stands twice in the list');
  const { items, products } = await readThings(list, today);
  const { all, models, unstated } = await readModels(today);
  const retired = await readRetired(products, today);
  const months = monthsBack(today, MONTHS);

  const files = new Map();
  for (const month of months) files.set(`${month}.json`, buildMonth({ month, made, today, items, models: all, retired, sources: SOURCES }));
  for (const item of items) files.set(`things/${item.slug}.json`, buildThing(item, months, today));
  files.set('index.json', { made, months, models, unstated, things: items.map(({ slug, name, also }) => ({ slug, name, also })) });

  // A year back something must have changed. If not, a source is broken, not the world quiet.
  const year = files.get(`${months[12]}.json`);
  insist(year.widely.length >= 10 && year.ended.length >= 5 && year.models.length >= 5, `too little for ${months[12]}: ${year.widely.length} versions, ${year.ended.length} ends, ${year.models.length} models`);
  const texts = [...files].map(([name, data]) => [name, JSON.stringify(data)]);
  for (const [name, text] of texts) insist(!/^\d{4}/.test(name) || Buffer.byteLength(text) <= 24_576, `${name} is larger than 24 KB`);

  await mkdir(join(out, 'things'), { recursive: true });
  for (const [name, text] of texts) await writeFile(join(out, name), text);
  return { files: texts.length, bytes: texts.reduce((n, [, t]) => n + Buffer.byteLength(t), 0), models: models.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--out');
  if (at < 0 || !process.argv[at + 1]) { console.error('Usage: node jobs/since.mjs --out <folder>'); process.exit(2); }
  try {
    const done = await run(process.argv[at + 1]);
    console.log(`SINCE: ${done.files} files, ${Math.round(done.bytes / 1024)} KB, ${done.models} models with a stated cutoff`);
  } catch (error) { console.error(error.message); process.exit(1); }
}
