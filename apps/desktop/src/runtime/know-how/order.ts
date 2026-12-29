// 2.1.231 (23.12.2026): the one place where hits of the outside search are judged: pages found go in, the lists an agent sees
// come out, and who speaks on each. It goes by what can be seen on the address and the page, in any language: the few words a
// forum has in its address and eleven sites known as one, a link to its own prices, never by what a text says. A better judge (a small model, say) would
// take the place of craftList and toldList and of nothing else.
// Owns: which pages stay, their order, and what is said about who speaks. Never: fetches, or writes the lines (search.ts).

import type { SearchResult } from '../tools/builtin/web-search.ts';
import { starsText } from '../library/entry.ts';
import type { FoundPage } from './read.ts';

/** A page as far as it is known when the list is made: `asked` the question it answers, `known` a listed place (places.ts), `shut` one that lets no program in, `stars` a repository. */
export interface Found extends SearchResult { asked?: string; page?: FoundPage; known?: boolean; shut?: boolean; stars?: number }

/** Where people talk to each other: the address says so, in most languages with the same few words, or the site is known for it. "forum" counts as a part of a name too (eltern-forum.de), an everyday word only as a whole one: "simple-talk" is a magazine. "topic" only before a number: under /topics/ and /topic/performance big vendors put their explainers. On GitHub it is an issue or a discussion. A site's name counts as the host alone: who sells "Reddit marketing" has it in his path. */
const FORUM = /(?:^|[./-])(?:forum|foren|forums)(?:[./-]|$)|(?:^|[./])(?:community|communities|boards?|discuss|discussions?|talk|threads?|topic(?=\/\d)|showthread|viewtopic|questions?|frage)(?:[./]|$)/i;
const FORUM_SITE = /(?:^|\.)(?:reddit|gutefrage|stackexchange|stackoverflow|superuser|serverfault|mumsnet|metafilter|news\.ycombinator|lemmy|indiehackers)\.[a-z.]+$/i;
const GITHUB_TALK = /^\/[^/]+\/[^/]+\/(?:issues|discussions)\/\d+/;
const isForum = (url: string): boolean => {
  const { hostname, pathname } = new URL(url);
  return FORUM.test(hostname + pathname) || FORUM_SITE.test(hostname) || (hostname === 'github.com' && GITHUB_TALK.test(pathname));
};

/** A forum's front page or one of its lists: tomorrow other threads stand there, and none of them was found. */
const isForumFront = (url: string): boolean => isForum(url) && /^\/(?:active|ask|best|categories|hot|latest|new|newest|show|top)?\/?$/i.test(new URL(url).pathname) && !new URL(url).search;

/** So often for each 1,000 characters, and at least so often at all: a page that speaks mostly of itself. */
const OWN_NAME = 1.2;
const OWN_NAME_LEAST = 4;

/** The part before a country's ending that is no name: co.uk, com.au, or.at. */
const SECOND_LEVEL = /^(?:co|com|org|net|edu|ac|gov|gv|or|ne)$/;

/** A letter a host name is written with: next to one, a name is only part of a word. Japanese or Chinese puts none between words. */
const LATIN = /\p{Script=Latin}/u;

/** How often the letters of `name` stand in a text as a name of their own (see ownName). */
function said(text: string, name: string): number {
  return [...text.matchAll(new RegExp([...name].join('[\\s-]?'), 'giu'))].filter((match) => {
    const [word] = match, before = text[match.index - 1] ?? '', after = text[match.index + word.length] ?? '';
    // a capital starts a word inside a run of letters too: "NICECrescendo" is two menu entries that lost their break
    const starts = !LATIN.test(before) || (/^\p{Lu}/u.test(word) && (/\p{Ll}/u.test(before) || /^.\p{Ll}/u.test(word)));
    return starts && (!LATIN.test(after) || (/\p{Lu}/u.test(after) && /\p{Ll}$/u.test(word)));
  }).length;
}

/** The name a site goes by: supergrow of www.supergrow.ai. */
function siteName(url: string): string {
  const parts = new URL(url).hostname.split('.');
  return (parts.at(parts.length > 2 && parts.at(-1)!.length === 2 && SECOND_LEVEL.test(parts.at(-2)!) ? -3 : -2) ?? '').replaceAll('-', '');
}

/** Pages no one's advert: a listed place, open source, people talking, GitHub, and a site the question itself names. */
const notItsOwn = ({ url, asked = '', known, stars }: Found, name: string): boolean =>
  !!known || stars !== undefined || name === 'github' || isForum(url) || (name.length >= OWN_NAME_LEAST && asked.toLowerCase().replace(/[\s-]/g, '').includes(name));

/** A maker's manual tells how his thing works, prices beside it or not. */
const MANUAL = /^(?:docs?|learn|developers?|support|help|manual|wiki)\.|\/(?:docs?|documentation|manual|reference|support|help)\//i;

/** The page of a site that sells something: who writes there wants a buyer. It may still know its field, so it stays, after the others. */
function seller(found: Found): boolean {
  const { hostname, pathname } = new URL(found.url);
  return !!found.page?.sells && !MANUAL.test(hostname) && !MANUAL.test(pathname) && !notItsOwn(found, siteName(found.url));
}

/** Left out: an advert, whose site sells what the page mostly speaks of, and a forum's front page. */
const leftOut = (found: Found): boolean => isForumFront(found.url) || (seller(found) && ownName(found) > 0);

/** How often a page says the name of its own site, when that is much: whoever writes "supergrow" twenty times on supergrow.ai has it to sell. The name counts as a word, its parts written apart or not, or inside one written with a capital ("OpusClip" on opus.pro): "notes" says nothing about note.com. A word of the question counts for nothing: remote.com on remote work. Nor does GitHub's: its pages are written by those who use it. */
function ownName(found: Found): number {
  const { page } = found, name = siteName(found.url);
  if (!page || name.length < OWN_NAME_LEAST || notItsOwn(found, name)) return 0;
  const times = said(page.text, name);
  return times >= OWN_NAME_LEAST && times / (Math.max(1_500, page.text.length) / 1_000) > OWN_NAME ? times : 0;
}

/** Who speaks, as far as it can be seen; nothing where it cannot, because a wrong word here is worse than none. */
export function whoSpeaks(found: Found): string {
  const own = ownName(found);
  return [
    found.known ? 'a place that knows this field' : '',
    found.stars === undefined ? '' : `open source, ${starsText(found.stars)}★`,
    isForum(found.url) ? 'people among themselves' : '',
    found.shut ? 'lets no program in: these are the search page\'s words' : '',
    own ? `says its own name ${own} times` : '',
    seller(found) ? 'its site sells something' : '',
  ].filter(Boolean).join(', ');
}

/** How the craft is done: listed places, then open source, then the search page's order; whoever sells something after them, whoever speaks mostly of himself last. */
export function craftList(found: readonly Found[]): Found[] {
  const place = (each: Found): number => (each.known ? 0 : each.stars !== undefined ? 1 : ownName(each) ? 4 : seller(each) ? 3 : 2);
  return found.filter((each) => !each.shut && !leftOut(each)).sort((a, b) => place(a) - place(b));
}

/**
 * For whom it went wrong, `asked` one list for each wording: those who talk among themselves first – the ones that open before
 * the ones that do not –, then the search page's order, sellers last, and one from each wording in turn.
 */
export function toldList(asked: ReadonlyArray<readonly Found[]>): Found[] {
  const place = (each: Found): number => (isForum(each.url) ? (each.page ? 0 : 1) : seller(each) || ownName(each) ? 3 : 2);
  // Reddit's threads let no program in, yet the search page's words on them often tell the case.
  const lists = asked.map((found) => found.filter((each) => !leftOut(each) && (!each.shut || /(?:^|\.)reddit\.com$/.test(new URL(each.url).hostname))).sort((a, b) => place(a) - place(b)));
  const longest = Math.max(0, ...lists.map((list) => list.length));
  const inTurn = Array.from({ length: longest }, (_, at) => lists.flatMap((list) => list[at] ?? [])).flat();
  return [...new Map(inTurn.map((each) => [each.url, each])).values()];
}
