// Finding: the same error first, then one full-text question to the database, put in order here.
// Order = first the texts that hold most of the words, then how well it fits x (0.4 + 0.6 x how well it is proven). /how says this in public, so whoever changes it changes both.
import { SIZE } from './config.mjs';
import { blacken, cut, parts, plain, print, tame, titlePrint } from './clean.mjs';
import { proven } from './state.mjs';
import { MARK, ROW, SEEN, best as bestOf, q as sql } from './store.mjs';

const set = (s) => new Set(s.split(' '));
const STOP = set('a an and are as at be been but by can could did do does for from get gets give got had has have how i if in into is it its me my no not of on or our should so than that the their then there these they this those to up us was we what when where which who why will with would you your '
  + 'der die das ein eine und oder ist im in mit bei auf fuer nicht wie was warum wenn ich');
const COMMON = set('error errors fail failed fails failing failure problem issue bug fix fixed work works working worked broken wrong cannot cant unable using use used new old run running file files code version line unexpected undefined null true false after before while during again users user appdata local roaming home program api app data set way');
/** Where it happened, not what: they alone make no text fit. */
const PLACE = set('windows linux macos mac ubuntu debian alpine docker container image server client node nodejs npm pip python javascript typescript java android ios chrome browser cloud install installed installing package packages module modules environment local machine build script command test tests project system type types object function method name value string');

/** Pieces that say as little in the languages without spaces: error, failed, cannot, problem, how, solve, use, file, run. */
const COMMON_PIECES = set(cut('错误 錯誤 报错 報錯 失败 失敗 无法 無法 不能 问题 問題 如何 怎么 怎麼 什么 什麼 为什么 解决 解決 方法 出现 使用 运行 文件 エラー 失敗しました できません 問題 解決 方法 使用 実行 発生 ファイル '
  + 'ไม่สามารถ ข้อผิดพลาด เกิดข้อผิดพลาด ล้มเหลว ปัญหา อย่างไร ทำไม ບໍ່ສາມາດ ຂໍ້ຜິດພາດ ຜິດພາດ ລົ້ມເຫຼວ ບັນຫາ មិនអាច កំហុស បរាជ័យ បញ្ហា မရပါ မအောင်မြင်ပါ အမှား ပြဿနာ'));
const weighPiece = (w) => (COMMON_PIECES.has(w) || /^[\p{Script=Hiragana}ー]+$/u.test(w) ? 0.3 : /\p{Script=Hiragana}/u.test(w) ? 0.5 : 1);

/** One character can stand for 18 (U+FDFA), so the length is cut before and after they are written out. */
const LONG = 9000;
/** Words as the full text keeps them: Latin letters lose their accents, every other script keeps its marks, and its letters stay in one piece. */
export function fold(s) {
  const text = String(s ?? '').slice(0, LONG);
  if (/^[\x00-\x7f\ue000]*$/.test(text)) return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); // the same result for plain English and code, with small patterns: a search folds 25 texts, each with MARK (\ue000) in its tags
  const apart = text.normalize('NFKD').slice(0, LONG);
  return (/\p{M}/u.test(apart) ? apart.replace(/(^|[^\p{L}\p{M}]|\p{Script=Latin})\p{M}+/gu, '$1') : apart).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}
/** Only what an ending adds in English is cut: errors, timed, installing. Too short a rest stays whole. */
function stem(w) {
  if (w.length < 5 || /\d/.test(w)) return w;
  const s = w.replace(/(ations?|ing|ies|ed|es|s)$/, '');
  return s.length >= 4 ? s : w;
}
/** From this share of the asked words on a text is about the same thing. Measured with 86 searches on our first 50 texts: the right one never had less, 32 of 35 foreign troubles found nothing above it. */
const CLOSE = 0.65;
/** Below this share a text is not named, unless nothing else is found: then the best NEAREST that hold two telling words are, as only near. A long question in other words than the text held 0.27 and 0.29. */
const NEAR = 0.4, NEAREST = 3;
const weigh = (w) => (STOP.has(w) ? 0 : /^\d+$/.test(w) ? 0.5 : COMMON.has(w) || PLACE.has(w) ? 0.3 : w.length < 3 ? 0.5 : 1);

/** The asked words with their weight, each once, at most twelve, the telling ones first. Of a run without spaces the pieces that stand side by side come before those that lie over them, so that twelve reach far. */
export function terms(text, most = 12) {
  const seen = new Set(), list = [];
  for (const [word, place, short] of parts(fold(text))) {
    if (word.length > 60 || (/^[0-9a-f]{12,}$/.test(word) && /\d/.test(word))) continue;
    const s = place < 0 ? stem(word) : word, weight = place < 0 ? weigh(word) : weighPiece(word);
    if (!weight || seen.has(s)) continue;
    seen.add(s);
    list.push({ word, stem: s, weight, at: list.length, over: place > 0 ? 1 : 0, short });
    if (list.length >= 60) break;
  }
  return list.sort((a, b) => b.weight - a.weight || a.over - b.over || b.stem.length - a.stem.length || a.at - b.at).slice(0, most);
}
/**
 * What the database is asked. With two telling words or more only they look for texts: "error" and "file" stand in half of all texts and would
 * have each of them ranked. The others still count in `share`. The topic of a text and whether it is held or hidden stand as marked words in the column tags
 * (MARK in store.mjs), so both narrow the search itself. Every word stands in quotes and holds only letters, their marks and digits, so nothing in it is a command for the search.
 */
function match(list, topic) {
  const told = list.filter((t) => t.weight === 1);
  const words = (told.length > 1 ? told : list).map((t) => (t.short || (t.stem.length >= 4 && !/^\d+$/.test(t.stem)) ? `"${t.stem}"*` : `"${t.stem}"`)).join(' OR ');
  return `(${words})${topic ? ` AND tags : "${MARK}${fold(topic)}"` : ''} NOT tags : "${MARK}away"`;
}
/**
 * `rank MATCH` and `ORDER BY rank` let the full text sort by itself and hand over one text after the other, the best first, until 25 are found that
 * everybody may see. With `ORDER BY bm25(...)` it hands over every text that holds one of the words, and each counts as a read row: 9,000 of 20,000 for
 * a usual question. The free plan has 5 million a day for everybody together. MOST is the end whatever stands in the way.
 */
const MOST = 400;

const inHay = (hay, t) => hay.includes(` ${t.stem}`);
function share(list, hay) {
  let all = 0, there = 0;
  for (const t of list) { all += t.weight; if (inHay(hay, t)) there += t.weight; }
  return all ? Math.min(1, there / Math.min(all, 8)) : 0;
}

/** Two different words, not just two prefixes of one (post, postgres). */
function twoTold(list, hay) {
  let first = '';
  for (const t of list) {
    if (t.weight !== 1 || !inHay(hay, t)) continue;
    if (!first) first = t.stem;
    else if (!first.startsWith(t.stem) && !t.stem.startsWith(first)) return true;
  }
  return false;
}

/** What the asker sees of his own words: one marked line without addresses. */
export const shown = (q) => tame(blacken(plain(q, SIZE.ask, false)).text).text.slice(0, 100).trim();

/**
 * @returns { asked, hits: [row of texts with `fit` and `close`: true = about the same thing, false = only near it], fewer: words for a wider search }
 */
export async function find(env, { q, limit = 5, topic = '', nearest = NEAREST, now = Date.now() }) {
  const text = plain(q, SIZE.ask), list = terms(text), asked = shown(text);
  const prints = [...new Set([titlePrint(text), print(text), ...text.split('\n').slice(0, 6).map(print)].filter((p) => p && p !== '='))];
  if (!list.length && !prints.length) return { asked, hits: [], fewer: '', list };
  // Languages without spaces stand in pieces there, about three times as long.
  const where = topic ? ' AND t.topic = ?2' : ' AND ?2 = \'\'', wide = cut(text) === text ? 1 : 3;
  const [exact, found] = (await env.PUBLIC.batch([
    sql(env, `SELECT ${ROW}, x.print FROM ${bestOf(topic ? 40 : 10)} CROSS JOIN texts t ON t.n = x.text WHERE ${SEEN}${where} GROUP BY t.n ORDER BY t.worked_named DESC, t.worked DESC, t.n DESC LIMIT 10`, JSON.stringify(prints), topic),
    sql(env, `SELECT ${ROW}, w.rank, w.hay FROM (
        SELECT rowid AS n, rank, title || ' ' || short || ' ' || substr(got, 1, ${500 * wide}) || ' ' || substr(fix, 1, ${700 * wide}) || ' ' || tags AS hay
        FROM words WHERE words MATCH ?1 AND rank MATCH 'bm25(4, 2, 3, 1, 3)' ORDER BY rank LIMIT ${MOST}
      ) w JOIN texts t ON t.n = w.n WHERE ${SEEN}${where} ORDER BY w.rank LIMIT 25`, list.length ? match(list, topic) : '"0"', topic),
  ])).map((r) => r.results);

  const best = found[0]?.rank || -1, by = new Map();
  for (const t of found) { const hay = ` ${fold(t.hay)}`; by.set(t.n, { ...t, share: share(list, hay), told: nearest > 0 && twoTold(list, hay), near: Math.max(0, t.rank / best), same: false }); }
  for (const t of exact) by.set(t.n, { ...(by.get(t.n) ?? { ...t, share: 0.6, near: 0.5 }), same: true });
  const faint = [];
  let hits = [];
  for (const t of by.values()) {
    const enough = t.same || t.share >= NEAR;
    if (!enough && !t.told) continue;
    const fits = 0.7 * Math.min(1, t.share + (t.same ? 0.3 : 0)) + 0.3 * t.near;
    const { hay, rank, share: s, near, told, same, print: p, ...row } = t;
    (enough ? hits : faint).push({ ...row, same, close: same || s >= CLOSE, fit: fits * (0.4 + 0.6 * proven(t, now)) * (t.state === 'NO LONGER TRUE' ? 0.6 : 1) });
  }
  const order = (a, b) => b.close - a.close || b.fit - a.fit || b.n - a.n;
  hits = hits.length ? hits.sort(order) : faint.sort(order).slice(0, nearest);
  const few = list.length > 2 ? list.slice(0, 2) : list.length === 2 ? list.slice(0, 1) : [];
  return { asked, hits: hits.slice(0, limit), all: hits.length, fewer: few.sort((a, b) => a.at - b.at).map((t) => encodeURIComponent(t.word)).join('-'), list };
}

/** Do two titles speak of the same thing? The share of the smaller one's words that the other one holds. */
export function alike(a, b) {
  const A = terms(a, 60), B = terms(b, 60), [few, many] = A.length <= B.length ? [A, B] : [B, A], hay = ` ${many.map((t) => t.stem).join(' ')} `;
  if (cut(a) === a || cut(b) === b) return share(few.slice(0, 12), hay);
  // Of runs in pieces all count: one other sign spoils two of them. A loan word in Katakana (データベース) makes five and says no more than two others.
  let all = 0, there = 0;
  for (const t of few) { const w = t.weight * (/^[\p{Script=Katakana}ー]+$/u.test(t.stem) ? 0.5 : 1); all += w; if (inHay(hay, t)) there += w; }
  return all ? there / all : 0;
}
