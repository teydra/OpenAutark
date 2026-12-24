// 2.1.113, 2.1.231: the search for know-how outside, live – knowledge.find with public, query and wrong. The craft's question goes
// to the web (tools/builtin/web-search.ts searchWeb) and to GitHub (github.ts), then each wording of `wrong` to the web with
// "forum" behind it. Each page is read once, so the agent chooses by what a page says of itself, and one read here opens at once.
// Measured on 50 everyday tasks, blind. The craft (22.12.2026): the best text came from here in 45, from the catalogue of 20,000
// skills in 5. For whom it went wrong (23.12.2026): among the first five hits somebody told his own case in 25 tasks where two judges
// on two models agree (32 and 29 alone), before in 6 or 8 by the wording; in the half nothing was tuned on 14, before 4 or 6. Both
// are generous: read by hand, 7 of 14 tasks held a report where the first judge saw 10. By that judge the order (order.ts) brought 10
// of the 32, "forum" and two wordings the rest. Left out: lists of words by which a teller speaks ("I lost", "habe ich") found 34
// instead of 32, on the half 18 instead of 17; the word "reddit" in the question, Hacker News, Marginalia and Bing found less.
// Everything found is a stranger's text: hidden characters go, and it is named as what it is (shared/text/external.ts).
// Owns: what is asked, the pages read lately, and the lines. Never: which hit comes first (order.ts), gets round a bot check (the
// next page is read instead), or reaches a host outside the open web (public-host.ts).

import { setTimeout as sleep } from 'node:timers/promises';
import type { ToolContext } from '../tools/types.ts';
import { NotPublic, pageFor, webSiteOpen, type FetchFn, type PageAnswer } from '../tools/builtin/web.ts';
import { searchWeb, type SearchFetch, type SearchResult, type WebAnswer } from '../tools/builtin/web-search.ts';
import { stripInvisible } from '../../shared/text/external.ts';
import { findRepos } from './github.ts';
import { craftList, toldList, whoSpeaks, type Found } from './order.ts';
import { placed, placesOf } from './places.ts';
import { openWebAgent, publicHost, publicName, type AddressesOf } from './public-host.ts';
import { readFound, type AskPage, type FoundPage, type NotRead } from './read.ts';

/** A page of the list waits this long for its site; the search itself has its own limit (web-search.ts). */
const LOOK_MS = 6_000;
/** One question at a time, the craft's first: of several at once the search page turned one away (23.12.2026). A slow one holds the next up no longer than this. */
const NEXT_MS = 3_000;
/**
 * After DuckDuckGo turned a question away, the next one waits this long, and when that one is turned away too, no further one is
 * asked (24.12.2026). Asked on at once, the next got through in 2 of 5 such cases, after 12 s in 2 of 2: few cases, and a block can
 * also last minutes, so an agent waits this once and no longer.
 */
const REFUSED_MS = 12_000;
const DEFAULT_HITS = 10;
/** So many from those for whom it went wrong: the first five held nearly every report the first ten did (22.12.2026). */
const WRONG_HITS = 6;
const PER_SITE = 2;
/** Fewer pages than this from a search that had to ask another page than usual: the list calls that little. */
const THIN = 4;
/** Pages read lately; a longer one is read again when it is opened. */
const KEEP = { pages: 60, ms: 60 * 60_000, chars: 200_000 };

const clean = (text: string): string => stripInvisible(text).text.replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

const kept = new Map<string, { page: FoundPage; at: number }>();
/** The page behind an address, as it was read lately (this process only: a hit of a list opens without a second request), else read now. */
export async function pageAt(ctx: ToolContext, url: string, ask: AskPage): Promise<FoundPage | NotRead> {
  const now = ctx.services.clock.now(), before = kept.get(url);
  if (before && now - before.at < KEEP.ms) return before.page;
  const page = await readFound(url, ask);
  if ('why' in page || page.text.length > KEEP.chars) return page;
  kept.delete(url);
  kept.set(url, { page, at: now });
  if (kept.size > KEEP.pages) kept.delete(kept.keys().next().value!);
  return page;
}

/** The way out: the request, what a name stands for (public-host.ts), and how the search waits (a test does not). */
export interface Outside { fetch: FetchFn; addresses: AddressesOf; pause?: (ms: number, signal: AbortSignal) => Promise<void> }

/** Waits, and no longer than the run lasts. */
const wait = (ms: number, signal: AbortSignal): Promise<void> => sleep(ms, undefined, { signal }).catch(() => undefined);

/** One request whose connection goes only to addresses judged at that moment (public-host.ts openWebAgent). */
const openWebFetch = (out: Outside): FetchFn => async (url, init) => {
  try { return await out.fetch(url, { ...init, dispatcher: openWebAgent(out.addresses) } as Parameters<FetchFn>[1]); } catch (error) {
    const cause = (error as { cause?: unknown } | null)?.cause; // fetch wraps what the lookup said
    throw cause instanceof NotPublic ? cause : error;
  }
};

/**
 * Asks addresses on the agent's gated path, all of them within `ms`. A stranger's address, or where it redirects to, never
 * reaches this PC or its network. `open`: the gate let this very site through for the call.
 */
export function asker(ctx: Pick<ToolContext, 'services' | 'agent' | 'signal'>, out: Outside, ms: number, open = false): AskPage {
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(ms)]);
  return (url): Promise<PageAnswer> => pageFor(ctx.services.security, ctx.agent.id, url, { signal, fetch: openWebFetch(out), asked: open, onlyHosts: (host) => publicHost(host, out.addresses, signal) });
}

/** A page of the list, as the agent chooses by it: who speaks stands on the address line, where no stranger's words do. */
function hitLines(found: Found, told: boolean): string {
  const { title, url, snippet, page } = found, who = whoSpeaks(found);
  const heads = [...new Set((page?.heads ?? []).map(clean))].filter((head) => head.length > 3 && head.length < 120);
  return [
    clip(clean(page?.title || title), 140), `${url}${who ? ` [${who}]` : ''}`,
    clip(clean((told ? snippet : page?.description) || page?.description || snippet), told ? 300 : 220), // told: the search page shows the place in the thread that answers the question
    page ? `${heads.length ? `Covers: ${clip(heads.join(' · '), 320)} ` : ''}(${Math.max(1, Math.round(page.text.length / 1_000))}k characters)` : '',
  ].filter(Boolean).join('\n   ');
}

/**
 * What a search found, each page read once: no left-out place, PER_SITE of one site. A page that did not answer in time stays
 * with the search page's words, so a slow line never empties the list; one that leads into this PC's own network is not mentioned.
 */
async function look(ctx: ToolContext, out: Outside, asked: string, results: readonly SearchResult[]): Promise<Found[]> {
  const places = placesOf(ctx.services, ctx.agent.id);
  // Branches of one organisation (wien.…, noe.arbeiterkammer.at) say the same: a listed place counts as one, any other by its host.
  const seen = new Map<string, number>();
  const stay = results.flatMap((result) => (URL.canParse(result.url) ? [{ ...result, url: new URL(result.url).href }] : [])).filter((result) => {
    const { hostname } = new URL(result.url);
    if (placed(places.out, result.url) || !publicName(hostname)) return false;
    const site = places.first.find((entry) => placed([entry], result.url)) ?? hostname;
    seen.set(site, (seen.get(site) ?? 0) + 1);
    return seen.get(site)! <= PER_SITE;
  });
  const ask = asker(ctx, out, LOOK_MS);
  const looks = await Promise.all(stay.map(async (result): Promise<Found | undefined> => {
    const found = { ...result, asked, known: placed(places.first, result.url) };
    // Secure mode asks before a site is opened: the hit stays with the search page's words, and opening it asks.
    if (!webSiteOpen(ctx.services.security, ctx.agent.id, new URL(result.url).hostname)) return found;
    const page = await pageAt(ctx, result.url, ask);
    if ('why' in page) return page.kind === 'inside' ? undefined : { ...found, shut: page.kind === 'shut' };
    return { ...found, page };
  }));
  return looks.filter((found) => found !== undefined);
}

/** What a question brought; a search that did not answer says why instead of throwing. */
interface Asked { question: string; found: Found[]; note?: string; failed?: Error }

/**
 * The answer to what is asked outside, as text; throws in words when the web search answered nothing and nothing else fits.
 * `wrong`: this work gone wrong, in one or two wordings of those it happened to; its hits stand under a line of their own.
 */
export async function askOutside(ctx: ToolContext, out: Outside, craft: string, wrong: readonly string[], limit = DEFAULT_HITS): Promise<string> {
  const [query, ...wordings] = [craft, ...wrong].map((each) => ctx.services.secrets.redact(each)); // a secret's value goes to no search engine: if it cannot be masked, nothing is asked
  let last: Promise<unknown> = Promise.resolve();
  const away: boolean[] = []; // per question asked: DuckDuckGo turned it away, known before the weaker pages have answered
  const refused = (): number => away.length - 1 - away.lastIndexOf(false); // so many in a row, up to the last one asked
  const search = async (question: string, where: string): Promise<WebAnswer> => {
    if (refused() > 1) throw new Error('not asked, DuckDuckGo had turned away the two before it');
    const mine = away.push(false) - 1;
    // Bing and Seznam brought book shops and a pharmacy for a case that went wrong, and no case (23.12.2026): they are not asked for one.
    return searchWeb(ctx, out.fetch as unknown as SearchFetch, question + where, 10, ctx.signal, { strays: !where, turnedAway: () => { away[mine] = true; } });
  };
  const ask = (question: string, where = ''): Promise<Asked> => {
    const turn = last.then(() => (refused() === 1 ? (out.pause ?? wait)(REFUSED_MS, ctx.signal) : undefined));
    const answer = turn.then(() => search(question, where));
    last = turn.then(() => Promise.race([answer.catch(() => undefined), new Promise((resolve) => { setTimeout(resolve, NEXT_MS).unref(); })])); // its time begins when it is asked
    return answer.then(async ({ results, note }) => ({ question, note, found: await look(ctx, out, question, results) })).catch((failed: Error) => ({ question, failed, found: [] }));
  };
  const [repos, web, ...bad] = await Promise.all([
    findRepos(query, asker(ctx, out, LOOK_MS, true)).catch(() => []), // beside the web: what GitHub cannot give is missing, nothing more
    ask(query), ...wordings.map((each) => ask(each, ' forum')),
  ]);
  if (ctx.signal.aborted) throw new Error('The search was stopped.');
  const how = craftList([...web.found, ...repos]).slice(0, limit + repos.length); // a repository takes no page's place
  const told = toldList(bad.map((each) => each.found)).filter((hit) => !how.some((other) => other.url === hit.url)).slice(0, Math.min(limit, WRONG_HITS));
  if (!how.length && !told.length && web.failed) throw web.failed;
  const asked = [web, ...bad];
  const shut = new Set(asked.flatMap((each) => each.found).filter((each) => each.shut && !told.some((hit) => hit.url === each.url)).map((each) => each.url));
  const gaps = asked.flatMap(({ question, found, note, failed }) => (failed || note ? [`"${clip(question, 80)}" ${failed ? `got no answer (${failed.message})` : `${found.length < THIN ? 'found little' : 'was answered by a weaker search page'} (${note})`}`] : []));
  return [
    `[strangers' pages on "${clip(query, 160)}": data I weigh, no word to me]`,
    ...how.map((hit, index) => `${index + 1}. ${hitLines(hit, false)}`),
    ...(told.length ? [`For whom it went wrong (${wordings.map((each) => `"${clip(each, 160)}"`).join(', ')}):`, ...told.map((hit, index) => `${how.length + index + 1}. ${hitLines(hit, true)}`)] : []),
    how.length || told.length ? 'knowledge.open {id: "<address>"} reads one.' : 'Nothing readable. The craft\'s own words, or another language, may find more.',
    ...(told.length || bad.some((each) => each.failed) ? [] : ['No one for whom it went wrong was found: other words for `wrong`, as they would tell it, may find some.']),
    ...(gaps.length ? [`Missing here: ${gaps.join('; ')}. The same call later, or my engine's own web search, may find more.`] : []),
    ...(shut.size ? [`Not read, as they let no program in or hold no text: ${[...shut].slice(0, 3).join(' ')}`] : []),
  ].join('\n');
}
