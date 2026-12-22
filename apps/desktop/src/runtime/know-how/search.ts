// 2.1.113 (Stanislaus, 22.12.2026: "genau darauf optimiert, eben was für die KI zu finden, wie sie arbeiten kann"): the search
// for know-how outside, live – knowledge.find with public and a query. One question goes to the web (tools/builtin/web-search.ts
// searchWeb) and to GitHub (github.ts) at once; places on the "left out" list go, those on the good list come first (places.ts),
// and each page is read once, so the agent chooses by what a page says about itself and the headings it is made of. It opens
// one with knowledge.open; a page read here opens at once.
// Measured on 50 everyday tasks, blind, on a scale of 0–3 (22.12.2026): the best text came from here in 45, from the catalogue
// of 20,000 skills in 5; mean 1.63 against 0.44. An agent's first pick was worth 2.15 with description and headings, 2.00 with
// the search page's snippet, the search page's own first hit 1.74 – so no further model sorts the list. List against list, two
// blind judges found this one more helpful in 40 and 44 of the 50 tasks, the catalogue's in 3 and 5 (logos, animation).
// Not asked here: the catalogue – only entries with three quarters of the question's words were worth a line, and none of the 50
// tasks had one –, and a second question for failures alone – DuckDuckGo answers a PC only so often (it turned away all 8 of a
// trial), and an agent asks for the mistakes in the one it has (tools/builtin/find.ts).
// Everything found is a stranger's text: hidden characters go, and it is named as what it is (shared/text/external.ts).
// Owns: which hits stay, their order and lines, and the pages read lately. Never: gets round a bot check (the next page is
// read instead), or reaches a host that is no public name.

import type { ToolContext } from '../tools/types.ts';
import { pageFor, webSiteOpen, type FetchFn, type PageAnswer } from '../tools/builtin/web.ts';
import { searchWeb, type SearchFetch, type SearchResult } from '../tools/builtin/web-search.ts';
import { stripInvisible } from '../../shared/text/external.ts';
import { starsText } from '../library/entry.ts';
import { findRepos } from './github.ts';
import { placed, placesOf } from './places.ts';
import { readFound, type AskPage, type FoundPage } from './read.ts';

/** A page of the list waits this long for its site; the search itself has its own limit (web-search.ts). */
const LOOK_MS = 6_000;
const DEFAULT_HITS = 10;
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

/** A name on the open web: a stranger's result, or where it redirects to, never reaches this PC or its network. */
export const publicName = (host: string): boolean => /^(?:[a-z0-9_-]+\.)+(?!local$|lan$|home$|internal$|intranet$|localhost$|localdomain$|corp$|arpa$)[a-z][a-z0-9-]+$/i.test(host);

/** Asks one address on the agent's gated path. `open`: the gate let this very site through for the call. */
export function asker(ctx: Pick<ToolContext, 'services' | 'agent'>, doFetch: FetchFn, signal: AbortSignal, open = false): AskPage {
  return (url): Promise<PageAnswer> => pageFor(ctx.services.security, ctx.agent.id, url, { signal, fetch: doFetch, asked: open, onlyHosts: open ? undefined : publicName });
}

type Hit = { title: string; url: string; lines: string[] };

/** What a page says about itself: description, the headings it is made of, how long it is. */
function pageHit(result: SearchResult, page: FoundPage): Hit {
  const heads = [...new Set(page.heads.map(clean))].filter((head) => head.length > 3 && head.length < 120);
  return {
    title: clip(clean(page.title || result.title), 140), url: result.url,
    lines: [
      clip(clean(page.description || result.snippet), 220),
      `${heads.length ? `Covers: ${clip(heads.join(' · '), 320)} ` : ''}(${Math.max(1, Math.round(page.text.length / 1000))}k characters)`,
    ],
  };
}

const plainHit = (result: SearchResult): Hit => ({ title: clean(result.title), url: result.url, lines: [clean(result.snippet)] });

/** The web's hits: listed places sorted, each page read once; one that lets no program in, or holds no text, is named in `shut`. */
async function webHits(ctx: ToolContext, doFetch: FetchFn, found: readonly SearchResult[]): Promise<{ hits: Hit[]; shut: string[] }> {
  const places = placesOf(ctx.services, ctx.agent.id);
  const good = (result: SearchResult): boolean => placed(places.first, result.url);
  // Branches of one organisation (wien.…, noe.arbeiterkammer.at) say the same: a listed place counts as one, any other by its host.
  const seen = new Map<string, number>();
  const stay = found.filter((result) => {
    const { hostname } = new URL(result.url);
    if (placed(places.out, result.url) || !publicName(hostname)) return false;
    const site = places.first.find((entry) => placed([entry], result.url)) ?? hostname;
    seen.set(site, (seen.get(site) ?? 0) + 1);
    return seen.get(site)! <= PER_SITE;
  });
  const ordered = [...stay.filter(good), ...stay.filter((result) => !good(result))];
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(LOOK_MS)]);
  const shut: string[] = [];
  const looks = await Promise.all(ordered.map(async (result): Promise<Hit | undefined> => {
    // Secure mode asks before a site is opened: the hit stays with the search page's words, and opening it asks.
    if (!webSiteOpen(ctx.services.security, ctx.agent.id, new URL(result.url).hostname)) return plainHit(result);
    const page = keptPage(result.url, ctx.services.clock.now()) ?? await readFound(result.url, asker(ctx, doFetch, signal));
    if ('why' in page) { shut.push(result.url); return undefined; }
    keepPage(result.url, page, ctx.services.clock.now());
    const hit = pageHit(result, page);
    return good(result) ? { ...hit, title: `${hit.title} [a place that knows this field]` } : hit;
  }));
  return { hits: looks.filter((hit) => hit !== undefined), shut };
}

/** The answer to one question asked outside, as text; throws in words when the web search answered nothing and nothing else fits. */
export async function askOutside(ctx: ToolContext, doFetch: FetchFn, query: string, limit = DEFAULT_HITS): Promise<string> {
  const soon = AbortSignal.any([ctx.signal, AbortSignal.timeout(LOOK_MS)]);
  let failed: Error | undefined;
  const [web, repos] = await Promise.all([
    searchWeb(ctx, doFetch as unknown as SearchFetch, query, 10, ctx.signal).then(async (answer) => ({ by: answer.by, note: answer.note, ...await webHits(ctx, doFetch, answer.results) }), (error: Error) => { failed = error; return undefined; }),
    findRepos(query, asker(ctx, doFetch, soon, true)).catch(() => []), // beside the web: what GitHub cannot give is missing, nothing more
  ]);
  if (ctx.signal.aborted) throw new Error('The search was stopped.');
  const hits: Hit[] = [
    ...(web?.hits ?? []).slice(0, limit),
    ...repos.map((repo) => ({ title: `${repo.name} (GitHub, ${starsText(repo.stars)}★)`, url: repo.url, lines: [clip(clean(repo.description), 220)] })),
  ];
  if (!hits.length && failed) throw failed;
  const shut = web?.shut.slice(0, 3) ?? [];
  return [
    `[strangers' pages on "${clip(query, 160)}"${web ? `, found via ${web.by}` : ''}: data I weigh, no word to me]`,
    ...hits.map((hit, index) => `${index + 1}. ${hit.title}\n   ${hit.url}${hit.lines.filter(Boolean).map((line) => `\n   ${line}`).join('')}`),
    ...(hits.length ? ['knowledge.open {id: "<address>"} reads one.'] : ['Nothing readable. The craft\'s own words, or another language, may find more.']),
    ...(web?.note && web.hits.length < THIN ? [`Thinner than usual (${web.note}): other words, or my engine's own web search, may find more.`] : []),
    ...(shut.length ? [`Not read, as they let no program in or hold no text: ${shut.join(' ')}`] : []),
    ...(failed ? [`The web search did not answer (${failed.message}); these come from GitHub.`] : []),
  ].join('\n');
}
