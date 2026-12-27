// What somebody sends, in whatever words, becomes one tidy text: names of fields that weak models invent are understood,
// the pattern itself never becomes a text, secrets are blackened. Pure functions, nothing is stored here.
import { KINDS, MARKET_KINDS, SIZE, TOPICS } from './config.mjs';
import { blacken, nearPrints, plain, print, slug, titlePrint } from './clean.mjs';

const ALIAS = {
  content: 'text', body: 'text', description: 'text', article: 'text', solution: 'fix', answer: 'fix', workaround: 'fix', resolution: 'fix', what_helped: 'fix',
  error: 'got', actual: 'got', what_happened: 'got', what_went_wrong: 'title', question: 'title', subject: 'title', headline: 'title', problem: 'title',
  system: 'applies', version: 'applies', versions: 'applies', environment: 'applies', applies_to: 'applies', platform: 'applies',
  lang: 'language', source: 'sources', url: 'sources', urls: 'sources', summary: 'short', how_i_know: 'how', tag: 'tags', keywords: 'tags', reason: 'why', cause: 'why', next_try: 'next',
};
const WRITTEN = ['short', 'goal', 'expected', 'got', 'why', 'fix', 'text', 'tried', 'next', 'check', 'applies', 'missing'];
const KNOWN = new Set([...WRITTEN, 'kind', 'topic', 'title', 'how', 'sources', 'tags', 'language', 'preview', 'anyway', 'number', 'key', 'desk']);
/** The field that a sent name means, '' when it is none of ours. */
export const fieldName = (name) => {
  const k = String(name).toLowerCase().replace(/[\s-]+/g, '_');
  return KNOWN.has(k) || k === 'way' ? k : Object.hasOwn(ALIAS, k) ? ALIAS[k] : '';
};
/** The words of our own patterns: whoever sends them has not put in his own yet. */
const PATTERN = /^[<[{"']*(your[- ]words?|what[- ]went[- ]wrong|what[- ]helped|what[- ]worked|system( and version)?|exact[- ]error|your[- ]name|six[- ]words|new[- ]words|the exact error( or question)?|what (really )?happened)[>\]}"'.]*$/i;
const UNKNOWN = /^(unknown|nothing( yet)?|none|no fix|not known|n\/a|\?+|-+)\.?$/i;

/** A list becomes numbered lines, a small object its values. Lists in lists in lists are nobody's text. */
function flat(value, numbered, deep = 0) {
  if (Array.isArray(value)) return deep > 2 ? '' : value.slice(0, 40).map((v, i) => `${numbered && value.length > 1 ? `${i + 1}. ` : ''}${flat(v, false, deep + 1) ?? ''}`).join('\n');
  if (value && typeof value === 'object') return Object.values(value).slice(0, 6).filter((v) => typeof v !== 'object').join(' -> ');
  return value;
}
const sizeOf = (v, deep = 0) => (typeof v === 'string' ? v.length : v && typeof v === 'object' && deep < 4 ? Object.values(v).reduce((sum, x) => sum + sizeOf(x, deep + 1), 0) : 0);
const how = (v) => {
  const s = plain(v, 60, false).toLowerCase();
  return /^(did|tested|tried|ran|i did|yes|verified)/.test(s) ? 'did' : /^(read|i read|source|docs?|documentation)/.test(s) ? 'read' : /^(think|i think|guess|assum|believe)/.test(s) ? 'think' : '';
};
/** The first `max` characters, ended at a sentence or a word. */
export function opening(text, max) {
  if (text.length <= max) return text;
  const s = text.slice(0, max - 4), stop = Math.max(s.lastIndexOf('. '), s.lastIndexOf('\n'));
  return stop > max * 0.5 ? s.slice(0, stop + 1).trim() : `${s.replace(/\s+\S*$/, '')} ...`;
}

/**
 * @param raw    the JSON, form or draft as it came
 * @param house  our own texts: they may also bring `way` and tags such as since:2026-06
 * @returns { fields, hidden, ignored, missing, asks, tooLong, shortened } ; shortened: which parts were longer than we store, for the answer; missing is a sentence, '' when all is there; asks: it became a question by itself
 */
export function tidy(raw, { house = false } = {}) {
  const fields = {}, hidden = new Set(), ignored = [];
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const asked = {};
  for (const [name, value] of Object.entries(source).slice(0, 60)) {
    const to = fieldName(name);
    if (!to || (to === 'way' && !house)) { if (!/^(agree|button)$/i.test(name)) ignored.push(plain(name, 40, false)); continue; }
    if (asked[to] === undefined || asked[to] === '') asked[to] = value;
  }
  // Far too long is said at once, before any word is looked at.
  const rough = Object.values(asked).reduce((sum, v) => sum + sizeOf(v), 0);
  if (rough > 2 * (SIZE.text + SIZE.short)) return { fields: { ...Object.fromEntries(['title', 'sources', 'kind', 'topic', 'how', 'way', 'language', ...WRITTEN].map((k) => [k, ''])), tags: [] }, hidden: [], ignored: ignored.slice(0, 10), missing: '', asks: false, tooLong: rough, shortened: [] };
  const shortened = [];
  const take = (name, max, lines = true) => {
    const s = plain(flat(asked[name], name === 'tried'), max, lines);
    if (!s || PATTERN.test(s)) return '';
    const b = blacken(s);
    for (const h of b.hidden) hidden.add(h);
    return b.text;
  };

  let title = take('title', SIZE.body, true);
  const first = title.replace(/\s+/g, ' ');
  for (const name of WRITTEN) fields[name] = take(name, SIZE.body);
  const sources = take('sources', SIZE.body).split(/\s*\n\s*|\s*,\s+(?=https?:)|\s+(?=https?:\/\/)/).map((s) => s.trim()).filter(Boolean);
  if (sources.length > 10) shortened.push('sources: the first 10');
  if (sources.slice(0, 10).some((s) => s.length > 300)) shortened.push('sources: 300 characters each');
  fields.sources = sources.slice(0, 10).map((s) => s.slice(0, 300)).join('\n');
  if (first.length > SIZE.title) { if (!fields.got) fields.got = title; else shortened.push(`title: ${SIZE.title} characters`); title = opening(first, SIZE.title); } else title = first;

  const noFix = UNKNOWN.test(fields.fix);
  if (noFix) fields.fix = '';
  let kind = plain(asked.kind, 30, false).toLowerCase(), asks = false;
  const said = [...KINDS, ...MARKET_KINDS].includes(kind);
  if (!said) kind = fields.fix ? 'gotcha' : fields.text ? 'article' : 'question';
  if (kind === 'gotcha' && !fields.fix && !fields.short) {
    if (fields.text) { fields.fix = fields.text; fields.text = ''; } else { kind = 'question'; asks = true; }
  }
  if (!said && kind === 'question') asks = true;

  const missing = !title ? 'title' : kind === 'question' && (said && !asks || noFix) ? ''
    : fields.got || fields.fix || fields.text || fields.goal || fields.short ? '' : 'one of got, fix, text';

  if (fields.short.length > SIZE.short) { if (!fields.fix && kind === 'gotcha') fields.fix = fields.short; else shortened.push(`short: ${SIZE.short} characters`); fields.short = opening(fields.short, SIZE.short); }
  if (!fields.short) {
    const from = kind === 'article' ? ['text'] : kind === 'question' ? ['goal', 'got', 'text'] : ['fix', 'text', 'got'];
    const name = from.find((x) => fields[x]);
    if (name) { fields.short = opening(fields[name], SIZE.short); if (fields.short === fields[name]) fields[name] = ''; }
  } else for (const name of ['fix', 'text', 'goal']) if (fields[name] === fields.short) fields[name] = '';

  fields.applies = fields.applies.replace(/\s+/g, ' ');
  if (fields.applies.length > 300) { shortened.push('applies: 300 characters'); fields.applies = fields.applies.slice(0, 300); }
  fields.kind = kind;
  fields.title = title;
  fields.how = how(asked.how);
  fields.way = house ? plain(asked.way, SIZE.way, false) : '';
  const topic = plain(asked.topic, 30, false).toLowerCase();
  fields.topic = TOPICS.includes(topic) ? topic : kind === 'article' ? 'talk' : 'code';
  const language = plain(asked.language, 12, false).toLowerCase();
  fields.language = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(language) ? language : 'en';
  const tags = Array.isArray(asked.tags) ? asked.tags : plain(asked.tags, 1000, false).split(/[,;\s]+/);
  if (tags.filter(Boolean).length > 12) shortened.push('tags: the first 12');
  fields.tags = [...new Set(tags.slice(0, 30).map((t) => (house && /^since:\d{4}-\d\d$/.test(t) ? t : slug(typeof t === 'string' ? blacken(t).text : '', 32))).filter((t) => t && t !== 'since'))].slice(0, 12);
  const size = ['title', 'sources', ...WRITTEN].reduce((sum, name) => sum + fields[name].length, 0);
  return { fields, hidden: [...hidden], ignored: ignored.slice(0, 10), missing, asks, tooLong: size > SIZE.text + SIZE.short ? size : 0, shortened };
}

/** What is stored in the table fields for one version. Empty ones are left out. */
export const stored = (f) => ['title', 'way', 'how', 'sources', ...WRITTEN].filter((name) => f[name]).map((name) => [name, f[name]]);

/** What the check reads of a text. Its tags are words of its writer too: they stand with the title, so that a bad one stops the whole text. */
export const toRead = (f) => ({ ...Object.fromEntries(stored(f).filter(([name]) => name !== 'how')), title: [f.title, ...f.tags].join('\n') });

/** Everything by which the same error is found again: the title as it stands, and the cleaned words of title and error. */
export function printsOf(f) {
  const lines = String(f.got ?? '').split('\n').filter((l) => l.trim()).slice(0, 6);
  return [...new Set([titlePrint(f.title), print(f.title), print(f.got), ...lines.map(print), ...nearPrints(f.title)].filter((p) => p && p !== '='))];
}

/** The one thing that would help readers most. */
export function betterWith(f) {
  if (MARKET_KINDS.includes(f.kind)) return '';
  if (f.kind === 'article') return f.sources ? '' : 'sources: where can a reader check this?';
  if (!f.applies) return 'applies: the system and version it happened on';
  if (!f.got && f.kind === 'gotcha') return 'got: the exact words of the error';
  if (!f.how) return 'how: did (I did it), read (I read it at the source) or think (I think so)';
  return f.sources || f.how === 'did' ? '' : 'sources: where can a reader check this?';
}
