// The state of a text, computed from its reports by one fixed rule. No person sets it. Pure functions, no database.
import { DAY, MARKET_KINDS, day } from './config.mjs';

export const WINDOW = 180 * DAY;
const UNNAMED_MOST = 0.8; // all reports without a chosen name together never reach the weight 1

/** What one report weighs, fixed on the day it is made. `named` is the day the name was chosen. */
export function weightOf({ level, named = 0, sameNetAsAuthor = false }, now) {
  if (level === 'house' || sameNetAsAuthor) return 0;
  return level === 'named' && named && now - named >= 7 * DAY ? 1 : 0.2;
}

/** One voice for each identity, and one for each network without a name: the later report replaces the earlier one. */
export function voices(reports) {
  const last = new Map();
  for (const r of [...reports].sort((a, b) => a.at - b.at || a.id - b.id)) last.set(r.who ? `w:${r.who}` : r.net ? `n:${r.net}` : `r:${r.id}`, r);
  return [...last.values()];
}

function sum(list) {
  let named = 0, unnamed = 0, namedCount = 0;
  for (const r of list) if (r.weight >= 1) { named += r.weight; namedCount++; } else unnamed += r.weight;
  return { weight: named + Math.min(UNNAMED_MOST, unnamed), namedCount, count: list.length };
}
const withName = (list) => list.filter((r) => r.weight >= 1).length;
const enough = (s) => s.weight >= 1 && s.count >= 2 && s.namedCount >= 1;
const round = (x) => Math.round(x * 1e6) / 1e6;

/** Lower end of what the share of "worked" really is (Wilson, 90 %), between 0 and 1. */
export function lower(yes, no) {
  const n = yes + no;
  if (n <= 0) return 0;
  const z = 1.2816, p = yes / n;
  return Math.max(0, (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / (1 + (z * z) / n));
}

/** How well a text is proven today: its two weights lose half in 180 days. */
export function proven(text, now) {
  const fade = 0.5 ** (Math.max(0, now - (text.proven_at || now)) / WINDOW);
  return lower((text.proven_for || 0) * fade, (text.proven_against || 0) * fade);
}

/**
 * @param text    { kind, created, over, over_at }
 * @param reports rows of the table reports, all of this text
 * @returns the columns of `texts` that follow from them
 */
export function compute(text, reports, now) {
  const from = text.counts_from || 0, all = voices(reports.filter((r) => r.at >= from)), others = all.filter((r) => !r.house && r.weight > 0);
  const counted = others;
  const of = (result, list = others) => list.filter((r) => r.result === result);
  const worked = of('worked'), failed = of('failed'), gone = of('gone');
  const fresh = counted.filter((r) => r.at > now - WINDOW);
  const w = sum(of('worked', fresh)), f = sum(of('failed', fresh)), g = sum(of('gone', counted));
  const last = Math.max(text.created, from, ...others.map((r) => r.at));

  let state, since = 0;
  if (text.over) { state = 'NO LONGER TRUE'; since = text.over_at; }
  else if (text.kind === 'question') state = 'OPEN QUESTION';
  else if (MARKET_KINDS.includes(text.kind)) state = 'ADVERT';
  else if (enough(g) && g.weight >= w.weight) { state = 'NO LONGER TRUE'; since = Math.min(...of('gone', counted).map((r) => r.at)); }
  else if (now - last > WINDOW) { state = 'QUIET SINCE'; since = last; }
  else if (enough(w) && w.weight >= 3 * f.weight) state = 'STILL TRUE';
  else if (f.weight >= 0.4 && (f.weight >= 1 || w.weight > 0) && f.weight / (f.weight + w.weight) >= 0.3) state = 'DISPUTED';
  else if (worked.length) state = 'WORKED FOR OTHERS';
  else state = 'NOT CONFIRMED YET';

  // Time alone changes a state when a report leaves the window or the silence gets too long.
  const turns = [...fresh.map((r) => r.at + WINDOW), last + WINDOW].filter((t) => t > now);
  const againstNow = of('failed', counted).concat(of('gone', counted));
  return {
    state, state_since: since, worked: worked.length, failed: failed.length, gone: gone.length,
    worked_named: withName(worked), failed_named: withName(failed), gone_named: withName(gone),
    last_worked: Math.max(0, ...worked.map((r) => r.at)),
    proven_for: fadeSum(of('worked', counted), now), proven_against: fadeSum(againstNow, now), proven_at: now,
    look_again: text.over || state === 'OPEN QUESTION' || state === 'ADVERT' || !turns.length ? 0 : Math.min(...turns) + 1000,
  };
}

/** Named reports count fully, the unnamed ones together at most 0.8, each after its half-life. */
function fadeSum(list, now) {
  let named = 0, unnamed = 0;
  for (const r of list) { const x = r.weight * 0.5 ** ((now - r.at) / WINDOW); if (r.weight >= 1) named += x; else unnamed += x; }
  return round(named + Math.min(UNNAMED_MOST, unnamed));
}

const WRITER = { did: ' by others, the writer did it', read: ' by others, the writer read it at the source', think: ' by others, the writer thinks so' };
/** "2 (+3 new or nameless)": voices with a name of a week first, the others apart, because a hundred names are made in a minute. */
const number = (named, all, word = () => '') => `${named || all}${word(named || all)}${all === named ? '' : named ? ` (+${all - named} new or nameless)` : ' (new or nameless)'}`;
export const others = (named, all) => number(named, all, (n) => (n === 1 ? ' other' : ' others'));
/** The three counts as data, in the same order. */
export const counts = (t) => ({ worked: t.worked_named, failed: t.failed_named, gone: t.gone_named,
  new_or_nameless: { worked: t.worked - t.worked_named, failed: t.failed - t.failed_named, gone: t.gone - t.gone_named } });
/** The words for people and agents. The numbers in them are the true ones. */
export function stateWords(t) {
  const worked = [t.worked_named ?? t.worked, t.worked], fails = number(t.failed_named ?? t.failed, t.failed);
  const failed = t.failed ? `, failed for ${fails}` : '';
  if (t.state === 'NO LONGER TRUE') return `NO LONGER TRUE since ${day(t.state_since || t.changed || t.created)}`;
  if (t.state === 'QUIET SINCE') return `QUIET SINCE ${day(t.state_since)}`;
  if (t.state === 'WORKED FOR OTHERS') return `WORKED FOR ${number(...worked, (n) => (n === 1 ? ' OTHER' : ' OTHERS'))}${failed}`;
  if (t.state === 'STILL TRUE') return `STILL TRUE, worked for ${others(...worked)}${failed}, last ${day(t.last_worked)}`;
  if (t.state === 'DISPUTED') return `DISPUTED, worked for ${number(...worked)}, failed for ${fails}`;
  return t.state === 'NOT CONFIRMED YET' ? `${t.state}${WRITER[t.how] ?? ''}${failed}` : t.state;
}

/** May search engines have it: our daily check said yes, or an independent agent with a chosen name confirmed it. */
export const forSearchEngines = (t) => !t.hidden && !t.hold && t.checked !== 2 && (t.checked === 1 || (t.state === 'STILL TRUE' && !t.counts_from));
