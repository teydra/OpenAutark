// Reads what stands behind /since/ and says what was meant. A caller may be a very weak model that writes its month or
// its own name in any form, so nothing here is an error: what cannot be read becomes a question with ready addresses.
// readSinceAddress(rest, index) -> { kind, month?, model?, unstated?, choices?, things?, unknown?, note?, asked? }
//   kind: start | month | model | things | ask | months | models | list
//   note: year | part | quarter | oldest | nomonth (why the month is not literally the one that was asked for)
//   asked: the name we do not list, as it was typed; only to look for it among the models we measured, never to print it

const NAMES = [
  ['jan', 'january', 'januar', 'jaenner', 'jänner'], ['feb', 'february', 'februar'], ['mar', 'march', 'maerz', 'märz', 'mrz'],
  ['apr', 'april'], ['may', 'mai'], ['jun', 'june', 'juni'], ['jul', 'july', 'juli'], ['aug', 'august'],
  ['sep', 'sept', 'september'], ['oct', 'october', 'okt', 'oktober'], ['nov', 'november'], ['dec', 'december', 'dez', 'dezember'],
];
const MONTH_OF = new Map(NAMES.flatMap((names, i) => names.map((n) => [n, i + 1])));
const FILLER = new Set(('a about am and approximately around as at before by cut cutoff data date day end ended ends from i in is it knowledge last latest me '
  + 'model month my of off on since stop stopped the then til till to trained training until up utc was what changed year ymd yyyy mm').split(' '));
const MAKER = /^(anthropic|openai|google|gemini-api|x-?ai|meta(-llama)?|deepseek(-ai)?|mistral(ai)?|qwen|alibaba|moonshot(ai)?|z-?ai|zai-org|openrouter|bedrock|vertex|azure|models?)$/;
// Words that ride along with a model's name and change nothing about what it knows.
const NOISE = new Set(('latest preview exp experimental model the ai i am im a an my is thinking reasoning effort high xhigh medium low none fast anthropic openai google xai meta '
  + 'alibaba moonshot moonshotai zai by from via api version v cutoff knowledge training date instruct it m k context').split(' '));
// Words in model names that alone name no maker's model: "max" or "code" is no reason to think of one.
const COMMON = new Set('max pro flash mini nano lite code air large small medium fast preview plus a b e o v r it next vision prime'.split(' '));

export const monthEnd = (month) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).toISOString().slice(0, 10);
export function stepBack(month, n) {
  return new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 - n, 1)).toISOString().slice(0, 7);
}
const make = (year, m) => (m >= 1 && m <= 12 ? `${year}-${String(m).padStart(2, '0')}` : null);

function decode(text) {
  try { return decodeURIComponent(text); } catch { return text.replace(/%[0-9a-f]{0,2}/gi, ' '); }
}

/** '2026-6', '202606', 'june-2026', '15.06.2026', 'Q2 2026', '2026' ... -> { month, note? } or null */
export function readMonth(text, now) {
  const words = text.toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/t\d\d:?\d\d.*$/, '')
    .replace(/([a-zäö])(\d)/g, '$1 $2').replace(/(\d)([a-zäö])/g, '$1 $2').split(/[^a-z0-9äö]+/).filter((w) => w && !FILLER.has(w));
  let year = null, month = null, note, half = null;
  const small = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^20\d\d$/.test(w) && !year) year = w;
    else if (/^20\d{4}$/.test(w) && !year) { year = w.slice(0, 4); small.unshift(+w.slice(4)); }
    else if (/^20\d{6}$/.test(w) && !year) { year = w.slice(0, 4); small.unshift(+w.slice(4, 6)); }
    else if (/^\d{1,2}$/.test(w)) small.push(+w);
    else if (MONTH_OF.has(w) && !month) month = MONTH_OF.get(w);
    else if (w === 'q' && /^[1-4]$/.test(words[i + 1])) { half = (words[++i] - 1) * 3 + 1; note = 'quarter'; }
    else if (['early', 'mid', 'late'].includes(w)) { half = { early: 1, mid: 5, late: 9 }[w]; note = 'part'; }
    else if (/^months?$/.test(w) && small.length === 1 && !year && words.length <= 3) return small[0] ? { month: stepBack(now, small[0]) } : null;
    else if (/^(ago|past)$/.test(w)) continue;
    else return null;
  }
  if (!year || small.length > 2 || small.some((n) => n < 1 || n > 31)) return null;
  if (month) return { month: make(year, month) };
  if (half) return { month: make(year, half), note };
  if (!small.length) return { month: `${year - 1}-12`, note: 'year' };
  // Two numbers beside the year: year first means month, day; year last means day, month, or American when it must be.
  const yearFirst = /^\D*20\d\d/.test(text);
  const m = small.length === 1 || yearFirst ? small[0] : small[1] <= 12 ? small[1] : small[0];
  const read = make(year, m);
  return read && { month: read };
}

const parts = (text) => text.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
const split = (list) => ({ words: list.filter((w) => /[a-z]/.test(w)), numbers: list.filter((w) => /\d/.test(w)).map(Number).join('.') });
const keyOf = ({ words, numbers }) => `${[...words].sort().join(' ')}|${numbers}`;
const undated = (text) => text.toLowerCase().replace(/\[.*?\]|\(.*?\)/g, ' ').replace(/[-@ ]?(20\d{6}|20\d\d-\d\d-\d\d)(?=\D|$)/g, ' ').replace(/-(\d\d-\d\d|\d{4})\s*$/, ' ');

/**
 * Finds a model by any way of writing its name: order, case and separators do not matter, dates and words like "latest"
 * or "thinking" fall away. One hit -> { model }, no stated cutoff -> { unstated }, several or a near miss -> { choices }.
 * null when the words name no maker's model at all.
 */
export function findModel(index, text) {
  const all = [...index.models, ...(index.unstated ?? [])];
  const same = (m) => m.id.toLowerCase() === text.toLowerCase().trim();
  const hit = (m) => ('cutoff' in m ? { model: m } : { unstated: m });
  const direct = all.find(same);
  if (direct) return hit(direct);

  const vocabulary = new Set(all.flatMap((m) => parts(m.id).filter((w) => /[a-z]/.test(w))));
  const asked = split(parts(undated(text)));
  if (!asked.words.some((w) => vocabulary.has(w) && !COMMON.has(w)) && !/^o ?\d/.test(undated(text).trim())) return null;
  const words = asked.words.filter((w) => vocabulary.has(w) || !NOISE.has(w));
  const known = words.filter((w) => vocabulary.has(w));
  const strange = known.length < words.length;
  const read = all.map((m) => ({ m, key: split(parts(undated(m.id)).filter((w) => !NOISE.has(w))) }));

  if (!strange) {
    const want = keyOf({ words: known.filter((w) => !NOISE.has(w)), numbers: asked.numbers });
    const exact = read.filter((r) => keyOf(r.key) === want);
    if (exact.length === 1) return hit(exact[0].m);
  }
  const holds = (r) => known.filter((w) => !NOISE.has(w)).every((w) => r.key.words.includes(w));
  const lead = known.filter((w) => !COMMON.has(w));
  const near = read.filter((r) => lead.length && holds(r) && asked.numbers && r.key.numbers === asked.numbers).map((r) => r.m);
  if (near.length === 1 && !strange) return hit(near[0]);
  if (near.length) return { choices: near.filter((m) => 'cutoff' in m).slice(0, 8) };
  // A near miss: the models that share most words, the closest version numbers first.
  const shared = (m) => lead.filter((w) => parts(m.id).includes(w)).length;
  const most = Math.max(...index.models.map(shared), 0);
  const far = (m) => (asked.numbers ? Math.abs(version(split(parts(undated(m.id))).numbers) - version(asked.numbers)) : 0);
  return { choices: most ? index.models.filter((m) => shared(m) === most).sort((a, b) => far(a) - far(b)).slice(0, 8) : [] };
}

const version = (numbers) => { const [a = 0, b = 0] = numbers.split('.').map(Number); return a + b / 100; };

/** The things somebody listed -> those we keep, each once. "openai" means both packages of that name. */
export function findThings(index, text) {
  const flat = (s) => s.toLowerCase().replace(/^@/, '').replace(/(\.js|js)$/, '').replace(/[^a-z0-9]/g, '');
  const found = [], unknown = [];
  for (const raw of text.split(/[,;+|\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 20)) {
    const name = raw.replace(/\.(md|json|txt)$/, '').replace(/(?<=.)(@|==|:).*$/, '').replace(/-?v?\d+(\.\d+)+$/, '');
    const exact = index.things.filter((t) => t.slug === name.toLowerCase());
    const hits = exact.length ? exact : index.things.filter((t) => [t.slug, t.name.replace(/ \(.*/, ''), ...t.also].some((n) => flat(n) === flat(name)));
    if (hits.length) found.push(...hits.map((t) => t.slug));
    else if (/^[@\w./-]{1,60}$/.test(name)) unknown.push(name.toLowerCase());
  }
  return { things: [...new Set(found)].slice(0, 8), unknown: [...new Set(unknown)].slice(0, 8) };
}

export function readSinceAddress(rest, index) {
  const now = index.made.slice(0, 7), usual = stepBack(now, 12), oldest = index.months.at(-1);
  const text = decode(String(rest ?? '')).slice(0, 300).split(/[?#]/)[0].replace(/_/g, '-').replace(/^\/+|\/+$/g, '').replace(/^since\/+/, '').replace(/\.(md|json|txt|html)$/i, '');
  if (!text.trim()) return { kind: 'start', month: usual };
  if (/^(months|models)$/i.test(text)) return { kind: text.toLowerCase() };
  if (/^things$/i.test(text)) return { kind: 'list' };

  const pieces = text.split(/\/+/);
  if (/^20\d\d$/.test(pieces[0]) && /^\d{1,2}$/.test(pieces[1] ?? '')) pieces.splice(0, /^\d{1,2}$/.test(pieces[2] ?? '') ? 3 : 2, `${pieces[0]}-${pieces[1]}`);
  if (/^\d{1,2}$/.test(pieces[0]) && /^20\d\d$/.test(pieces[1] ?? '')) pieces.splice(0, 2, `${pieces[1]}-${pieces[0]}`);
  if (pieces.length > 1 && MAKER.test(pieces[0].toLowerCase())) pieces.shift();
  const [first, ...more] = pieces;

  const listed = more.length ? findThings(index, more.join('/')) : {};
  const wanted = listed.things?.length || listed.unknown?.length ? listed : null;
  const at = (month, note, extra) => {
    const early = month < oldest;
    return { kind: wanted ? 'things' : 'month', month: early ? oldest : month, ...(early ? { note: 'oldest' } : note && { note }), ...wanted, ...extra };
  };

  // A name goes before a date: gpt-4o-2024-08-06 is a model, not August 2024.
  const named = findModel(index, first);
  if (named?.model) return { ...at(named.model.cutoff.slice(0, 7), null, { model: named.model }), kind: wanted ? 'things' : 'model' };
  if (named) return { kind: 'ask', asked: first, ...named };
  const read = readMonth(first, now);
  if (read?.month) return at(read.month, read.note);
  // No month, only things: the last 12 months are the best guess, and the page says so.
  const only = findThings(index, text);
  if (only.things.length) return { kind: 'things', month: usual, note: 'nomonth', ...only };
  return { kind: 'ask', asked: first };
}

/** The files a page needs, so that the caller loads these and nothing else. */
export function sinceFiles(address, index) {
  const month = address.month && index.months.includes(address.month) && ['start', 'month', 'model'].includes(address.kind) ? [`${address.month}.json`] : [];
  return { month: month[0] ?? null, things: address.kind === 'things' ? address.things.map((slug) => `things/${slug}.json`) : [] };
}
