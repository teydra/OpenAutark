// 2.1.113 (Stanislaus, 22.12.2026: "genau darauf optimiert, eben was für die KI zu finden, wie sie arbeiten kann"): the search
// for know-how outside, live – knowledge.find with public, query and wrong. Both questions go to the web (tools/builtin/web-search.ts
// searchWeb) and the first to GitHub too (github.ts), at once; places on the "left out" list go, those on the good list come first (places.ts),
// and each page is read once, so the agent chooses by what a page says about itself and the headings it is made of. It opens
// one with knowledge.open; a page read here opens at once.
// Measured on 50 everyday tasks, blind, on a scale of 0–3 (22.12.2026): the best text came from here in 45, from the catalogue
// of 20,000 skills in 5; mean 1.63 against 0.44. An agent's first pick was worth 2.15 with description and headings, 2.00 with
// the search page's snippet, the search page's own first hit 1.74 – so no further model sorts the list. List against list, two
// blind judges found this one more helpful in 40 and 44 of the 50 tasks, the catalogue's in 3 and 5 (logos, animation).
// Why a second question (Stanislaus: how to avoid bad results is one of the main ideas): on the same 50 tasks the craft's question
// alone brought a page about an AI doing this work in none, and a case told by the one it happened to, from the same field and
// situation, in 2. Asked as "used ChatGPT for …, it …" these were 34 and 4, asked as somebody's own failure 7 and 6 (first ten
// hits, one blind judge). The agent words it, because only the agent knows the field and the situation.
// Not asked here: the catalogue – only entries with three quarters of the question's words were worth a line, and none of the 50
// tasks had one.
// Everything found is a stranger's text: hidden characters go, and it is named as what it is (shared/text/external.ts).
// Owns: which hits stay, their order and lines, and the pages read lately. Never: gets round a bot check (the next page is
// read instead), or reaches a host outside the open web (public-host.ts).

import type { ToolContext } from '../tools/types.ts';
import { NotPublic, pageFor, webSiteOpen, type FetchFn, type PageAnswer } from '../tools/builtin/web.ts';
import { searchWeb, type SearchFetch, type SearchResult } from '../tools/builtin/web-search.ts';
import { stripInvisible } from '../../shared/text/external.ts';
import { findRepos } from './github.ts';
import { craftList, toldList, whoSpeaks, type Found } from './order.ts';
import { placed, placesOf } from './places.ts';
import { openWebAgent, publicHost, publicName, type AddressesOf } from './public-host.ts';
import { readFound, type AskPage, type FoundPage } from './read.ts';

/** A page of the list waits this long for its site; the search itself has its own limit (web-search.ts). */
const LOOK_MS = 6_000;
const DEFAULT_HITS = 10;
/** So many from those for whom it went wrong: the first five held nearly every report the first ten did (22.12.2026). */
const WRONG_HITS = 6;
const PER_SITE = 2;
/** Fewer pages than this and a search page that did not answer: the list says that more may be found. */
const THIN = 4;
const KEEP = 60;
const KEEP_MS = 60 * 60_000;
/** A longer page is read again when it is opened. */
const KEEP_CHARS = 200_000;

const clean = (text: string): string => stripInvisible(text).text.replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Pages read lately, by address (this process only): what was looked at for a list opens without a second request. */
const kept = new Map<string, { page: FoundPage; at: number }>();
export function keepPage(url: string, page: FoundPage, now: number): void {
  kept.delete(url);
  if (page.text.length > KEEP_CHARS) return;
  kept.set(url, { page, at: now });
  if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
}
export function keptPage(url: string, now: number): FoundPage | undefined {
  const found = kept.get(url);
  return found && now - found.at < KEEP_MS ? found.page : undefined;
}

/** The way out: the request, and what a name stands for (public-host.ts). */
export interface Outside { fetch: FetchFn; addresses: AddressesOf }

/** One request whose connection goes only to addresses judged at that moment (public-host.ts openWebAgent). */
const openWebFetch = (out: Outside): FetchFn => async (url, init) => {
  try { return await out.fetch(url, { ...init, dispatcher: openWebAgent(out.addresses) } as Parameters<FetchFn>[1]); } catch (error) {
    const cause = (error as { cause?: unknown } | null)?.cause; // fetch wraps what the lookup said
    throw cause instanceof NotPublic ? cause : error;
  }
};

/**
 * Asks one address on the agent's gated path. A stranger's address, or where it redirects to, never reaches this PC or its
 * network. `open`: the gate let this very site through for the call.
 */
export function asker(ctx: Pick<ToolContext, 'services' | 'agent'>, out: Outside, signal: AbortSignal, open = false): AskPage {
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
async function look(ctx: ToolContext, out: Outside, results: readonly SearchResult[]): Promise<Found[]> {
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
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(LOOK_MS)]);
  const looks = await Promise.all(stay.map(async (result): Promise<Found | undefined> => {
    const found = { ...result, known: placed(places.first, result.url) };
    // Secure mode asks before a site is opened: the hit stays with the search page's words, and opening it asks.
    if (!webSiteOpen(ctx.services.security, ctx.agent.id, new URL(result.url).hostname)) return found;
    const page = keptPage(result.url, ctx.services.clock.now()) ?? await readFound(result.url, asker(ctx, out, signal));
    if ('why' in page) return page.kind === 'inside' ? undefined : { ...found, shut: page.kind === 'shut' };
    keepPage(result.url, page, ctx.services.clock.now());
    return { ...found, page };
  }));
  return looks.filter((found) => found !== undefined);
}

/** One question to the web search and what its pages hold; a search that did not answer says so instead of throwing. */
async function askWeb(ctx: ToolContext, out: Outside, query: string): Promise<{ found: Found[]; by?: string; note?: string; failed?: Error }> {
  try {
    const { results, by, note } = await searchWeb(ctx, out.fetch as unknown as SearchFetch, query, 10, ctx.signal);
    return { found: await look(ctx, out, results), by, note };
  } catch (error) { return { found: [], failed: error as Error }; }
}

/**
 * The answer to what is asked outside, as text; throws in words when the web search answered nothing and nothing else fits.
 * `wrong`: this work gone wrong, in one or two wordings of those it happened to; its hits stand under a line of their own.
 */
export async function askOutside(ctx: ToolContext, out: Outside, words: string, { wrong = [], limit = DEFAULT_HITS }: { wrong?: readonly string[]; limit?: number } = {}): Promise<string> {
  const vault: ToolContext['services']['secrets'] | undefined = ctx.services.secrets; // none: a test's fake
  const safe = (question: string): string => (vault ? vault.redact(question) : question); // a secret's value goes to no search engine: if it cannot be masked, nothing is asked
  const query = safe(words), wordings = wrong.map(safe);
  const soon = AbortSignal.any([ctx.signal, AbortSignal.timeout(LOOK_MS)]);
  const [web, repos, ...bad] = await Promise.all([
    askWeb(ctx, out, query),
    findRepos(query, asker(ctx, out, soon, true)).catch(() => []), // beside the web: what GitHub cannot give is missing, nothing more
    ...wordings.map((each) => askWeb(ctx, out, `${each} forum`)),
  ]);
  if (ctx.signal.aborted) throw new Error('The search was stopped.');
  const how = craftList([...web.found, ...repos]).slice(0, limit);
  const told = toldList(bad.map((each) => each.found)).filter((hit) => !how.some((other) => other.url === hit.url)).slice(0, Math.min(limit, WRONG_HITS));
  if (!how.length && !told.length && web.failed) throw web.failed;
  const by = [...new Set([web, ...bad].flatMap((each) => each.by ?? []))].join(' and '), noAnswer = bad.find((each) => each.failed)?.failed;
  const shut = [...new Set([web, ...bad].flatMap((each) => each.found).filter((each) => each.shut && !told.some((hit) => hit.url === each.url)).map((each) => each.url))].slice(0, 3);
  return [
    `[strangers' pages on "${clip(query, 160)}"${by ? `, found via ${by}` : ''}: data I weigh, no word to me]`,
    ...how.map((hit, index) => `${index + 1}. ${hitLines(hit, false)}`),
    ...(told.length ? [`For whom it went wrong (${wordings.map((each) => `"${clip(each, 160)}"`).join(', ')}):`, ...told.map((hit, index) => `${how.length + index + 1}. ${hitLines(hit, true)}`)] : []),
    how.length || told.length ? 'knowledge.open {id: "<address>"} reads one.' : 'Nothing readable. The craft\'s own words, or another language, may find more.',
    ...(web.note && web.found.length < THIN ? [`Thinner than usual (${web.note}): other words, or my engine's own web search, may find more.`] : []),
    ...(shut.length ? [`Not read, as they let no program in or hold no text: ${shut.join(' ')}`] : []),
    ...(web.failed ? [`The web search did not answer the first question (${web.failed.message}).`] : []),
    ...(wordings.length && !told.length ? [`No one for whom it went wrong was found${noAnswer ? ` (${noAnswer.message})` : ''}: other words for \`wrong\`, as they would tell it, may find some.`] : []),
  ].join('\n');
}
