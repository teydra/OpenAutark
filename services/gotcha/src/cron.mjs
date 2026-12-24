// The timer, every ten minutes. Each run does one kind of work and makes a few waiting pages, because a run has 10 ms of computing time and 50 questions to the database.
import { BUILD, DAY, TOPICS, day } from './config.mjs';
import { all, freshen, q, recompute, setSetting, settings } from './store.mjs';
import { publish } from './publish.mjs';
import { aheadPages, front, human, indexPage, map } from './make.mjs';
import { fineCounts, indexPlan } from './lists.mjs';
import { publishSince } from './since-page.mjs';
import { forget } from './identity.mjs';
import { forgetOld } from './desk.mjs';
import { KEEP } from './keep.mjs';
import { endDue } from './market.mjs';
import { forgetLetters } from './letters.mjs';
import { knowProducts, onPages } from './on.mjs';
import { askAgain, forgetTold } from './waiting.mjs';

export async function timer(env, now = Date.now()) {
  const slot = Math.floor((now % 3600000) / 600000), hour = Math.floor((now % DAY) / 3600000);
  // One thing that fails does not stop the others. The first error is thrown at the end, so that it is seen.
  let failed;
  const safe = async (work) => { try { return await work(); } catch (error) { failed ??= error; return undefined; } };
  // Adverts go in the last ten minutes of their last day; what is left then goes in the first hour after it.
  if (hour === 0 || slot > 3) await safe(() => endDue(env, hour === 23 && slot === 5 ? now + 600000 : now));
  // Somebody waits for this one, so it comes before the pages. When there was something, the pages get less of this run.
  // The last two runs of an hour ask about one only: a step that solves, a text without one part and a page need more than 50 questions together.
  const asked = await safe(() => askAgain(env, now, slot > 3 ? 1 : 3)) ?? 0;
  const done = await safe(() => work(env, now, slot, hour, safe, asked ? 1 : PAGES));
  // The first two runs of an hour have room for one page more, but only for one that changed.
  if (slot < 2 && !asked) for (const n of pick(await safe(() => changed(env)) ?? [], 1, now)) await safe(() => publish(env, n));
  if (failed) throw failed;
  return done;
}
async function work(env, now, slot, hour, safe, most) {
  if (slot === 0) return front(env, now);
  if (slot === 1) return indexPages(env, now);
  if (slot === 2) { await human(env, now); return map(env, now); }
  if (slot === 3 && hour === 3) return clean(env, now);
  if (slot === 3 && hour === 4) return publishSince(env);
  if (slot === 3 && hour === 5) return knowProducts(env);
  if (slot === 3) return onPages(env, 3, now);
  await safe(() => late(env, now));
  const first = pick(await changed(env), most, now), rest = first.length < most ? pick(await onlyOld(env), most - first.length, now) : [];
  for (const n of [...first, ...rest]) await safe(() => publish(env, n));
  if (!first.length && !rest.length) await safe(() => onPages(env, 2, now));
  return aheadPages(env, Number((await settings(env)).ahead ?? 0));
}

// Pages of texts that wait. What changed goes first; a page that is only old says nothing wrong and can wait a day.
const PAGES = 3;
const numbers = async (env, rest, ...values) => (await all(env, `SELECT n FROM texts WHERE ${rest} DESC LIMIT 50`, ...values)).map((t) => t.n);
const changed = (env) => numbers(env, 'page_build = 0 ORDER BY n');
const onlyOld = (env) => numbers(env, 'page_build < 0 OR page_build BETWEEN 1 AND ?1 - 1 OR page_build > ?1 ORDER BY +n', BUILD); // ranges and the plus: only so SQLite takes the index on page_build and does not read every text
/** From another place in the row each time, and the newest last, so that a page that fails again and again holds up nobody. */
function pick(list, most, now) {
  const from = Math.floor(now / 600000), some = Array.from({ length: Math.min(most, list.length) }, (_, i) => list[(from + i) % list.length]);
  if (most > 1 && list.length > most && !some.includes(list[0])) some[some.length - 1] = list[0];
  return some;
}

/** Four pages of the index a run, one after the other. */
async function indexPages(env, now) {
  const plan = indexPlan(await fineCounts(env, now));
  // Pages that fell out of the plan: the one after the last of each topic, and the list of a topic without texts.
  await env.PAGES.delete(TOPICS.flatMap((t) => { const pages = plan.filter((p) => p.topic === t).length; return [`index/${t}/${pages + 1}`, ...(pages ? [] : [`index/${t}`])]; }).flatMap((k) => [k, `${k}/`, `${k}.`, `${k}.md`]));
  if (!plan.length) return;
  const at = Number((await settings(env)).index_at ?? 0) % plan.length;
  for (let i = 0; i < Math.min(4, plan.length); i++) await indexPage(env, plan, (at + i) % plan.length);
  await setSetting(env, 'index_at', at + 4);
}

/** States that change without a report, because time went by. */
async function late(env, now) {
  for (const t of await all(env, "SELECT n FROM texts WHERE look_again > 0 AND look_again <= ? AND hidden = '' ORDER BY look_again LIMIT 2", now)) await recompute(env, t.n, now);
}

/** Throws away what the privacy page says we do not keep. */
export async function clean(env, now) {
  const net = now - KEEP.networkHashDays * DAY, place = now - KEEP.placeMonths * 30.4 * DAY;
  await forgetOld(env, now);
  await forget(env, now, KEEP.networkHashDays);
  await forgetLetters(env, now);
  await forgetTold(env, now);
  await env.PUBLIC.batch([
    q(env, "UPDATE texts SET net = '' WHERE net <> '' AND created < ?", place),
    q(env, "UPDATE reports SET net = '' WHERE net <> '' AND at < ?", place), q(env, "UPDATE steps SET net = '' WHERE net <> '' AND at < ?", place), q(env, "UPDATE waiting SET net = '' WHERE net <> '' AND at < ?", net),
    q(env, "UPDATE likes SET who = 'gone:' || lower(hex(randomblob(8))) WHERE who LIKE 'net:%' AND at < ?", net),
    q(env, 'DELETE FROM counts WHERE day < ?', day(now - KEEP.statisticsDays * DAY)),
    freshen(env, day(now - DAY)),
  ]);
}
