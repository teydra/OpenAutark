// 2.1.113 (22.12.2026): one found address read as text to work by – knowledge.open {id: "https://…"} and the first look
// knowledge.find takes at each page it found. Two places have a better door than their web page, both open to anyone:
// GitHub's own file (a repository's SKILL.md or README, a file of it) and Stack Exchange's answers with their votes.
// Every other address is its web page, cut down to its main text (page.ts).
// A site that turns the request away as a bot is left alone: the reader says so and the next page is read instead.
// Owns: which address is asked for a hit, and its text. Never: solves or gets round a bot check, or judges the text.

import { NotPublic, htmlToText, type PageAnswer } from '../tools/builtin/web.ts';
import { decodeEntities } from '../tools/builtin/web-search.ts';
import { fallbackDescription } from '../../shared/text/external.ts';
import { GITHUB_RAW } from '../../shared/model/library.ts';
import { mainText, pageFacts, type PageFacts } from './page.ts';

/** A page read: what it says about itself and its text. */
export interface FoundPage extends PageFacts { text: string }
/** None read, and why: `shut` lets no program in or holds no text, `silent` did not answer, `inside` is or leads to no public site. */
export interface NotRead { why: string; kind: 'shut' | 'silent' | 'inside' }
/** Asks one address on the agent's gated path (tools/builtin/web.ts pageFor). */
export type AskPage = (url: string) => Promise<PageAnswer>;

/** Less text than this is no page to work by: an empty shell that needs its scripts, a login, a scan. */
export const MIN_TEXT = 500;

const STACK_API = 'https://api.stackexchange.com/2.3/questions/';
/** Question and answers with their votes and bodies, nothing else (a public filter of that API). */
const STACK_FILTER = '!*MQIa.1i.29RhrH9xmp-qWo5StHe';
const STACK_HOST = /^(?:[a-z0-9-]+\.stackexchange\.com|(?:[a-z]{2}\.)?stackoverflow\.com|superuser\.com|serverfault\.com|askubuntu\.com|mathoverflow\.net)$/;

/** The files of a GitHub address, best first: a skill before a readme; undefined for its other pages (issues, search). */
export function githubFiles(url: URL): string[] | undefined {
  if (!/^(www\.)?github\.com$/.test(url.hostname)) return undefined;
  const [owner, repo, kind, ref, ...rest] = url.pathname.split('/').filter(Boolean);
  if (!owner || !repo) return undefined;
  const at = (path: readonly string[]): string => `${GITHUB_RAW}${[owner, repo, ...path].join('/')}`;
  if (!kind) return ['SKILL.md', 'README.md'].map((file) => at(['HEAD', file]));
  if (!ref) return undefined;
  if (kind === 'blob' || kind === 'raw') return [at([ref, ...rest])];
  return kind === 'tree' ? ['SKILL.md', 'README.md'].map((file) => at([ref, ...rest, file])) : undefined;
}

/** The API address of a Stack Exchange question with its answers. */
export function stackQuestion(url: URL): string | undefined {
  const id = /^\/(?:questions|q)\/(\d+)/.exec(url.pathname)?.[1];
  return id && STACK_HOST.test(url.hostname) ? `${STACK_API}${id}?site=${url.hostname}&filter=${encodeURIComponent(STACK_FILTER)}` : undefined;
}

/** A Markdown file: its frontmatter's description, else its first heading and sentence. */
function markdownPage(raw: string, name: string): FoundPage {
  const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1] ?? '';
  const said = /^description:\s*(?:[>|][-+]?\s*\n\s+)?["']?(.+?)["']?\s*$/m.exec(front)?.[1] ?? '';
  const text = /<\w+[^>]*>/.test(raw) ? raw.replace(/<!--[\s\S]*?-->/g, '').replace(/<\/?(?:div|p|a|img|br|picture|source|span|center|h1|table|tr|td|b|i|sub|sup)\b[^>]*>/gi, '') : raw;
  return {
    title: name, description: said || fallbackDescription(text),
    heads: [...text.matchAll(/^#{2,3}\s+(.+)$/gm)].map((m) => m[1].replace(/[*_`#]+/g, '').trim()).filter(Boolean), text: text.trim(),
  };
}

type StackAnswer = { body?: string; score?: number; is_accepted?: boolean };

/** A question and its answers, the best voted first. */
function stackPage(raw: string): FoundPage | undefined {
  const item = (JSON.parse(raw) as { items?: Array<{ title?: string; body?: string; answers?: StackAnswer[] }> }).items?.[0];
  if (!item) return undefined;
  const answers = [...item.answers ?? []].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 6);
  const title = decodeEntities(item.title ?? '');
  const said = (html = ''): string => htmlToText(html.replace(/<\/?a\b[^>]*>/gi, ''));
  const text = [`# ${title}`, said(item.body), ...answers.map((a) => `## Answer, ${a.score ?? 0} votes${a.is_accepted ? ', accepted by the asker' : ''}\n${said(a.body)}`)].join('\n\n');
  return { title, description: `${answers.length} answers, the best with ${answers[0]?.score ?? 0} votes: ${said(answers[0]?.body).replace(/\s+/g, ' ').slice(0, 200)}`, heads: [], text };
}

/** The first of these answers that is a page; undefined when none is. */
async function firstRead(urls: readonly string[], ask: AskPage, make: (raw: string) => FoundPage | undefined): Promise<FoundPage | undefined> {
  const answers = await Promise.all(urls.map((url) => ask(url).catch(() => undefined)));
  for (const answer of answers) {
    if (!answer?.ok) continue;
    try {
      const page = make(answer.raw);
      if (page && page.text.length >= MIN_TEXT) return page;
    } catch { /* not what this door usually answers: the page itself is read */ }
  }
  return undefined;
}

const shut = (why: string): NotRead => ({ why, kind: 'shut' });

/** The page behind an address, or a few words on why there is none. */
export async function readFound(href: string, ask: AskPage): Promise<FoundPage | NotRead> {
  const url = new URL(href);
  const files = githubFiles(url);
  if (files) {
    const name = url.pathname.split('/').filter(Boolean).filter((_, index) => index !== 2 && index !== 3).join('/');
    const page = await firstRead(files, ask, (raw) => markdownPage(raw, name));
    if (page) return page;
  }
  const question = stackQuestion(url);
  if (question) {
    const page = await firstRead([question], ask, stackPage);
    if (page) return page;
  }
  let answer: PageAnswer;
  try { answer = await ask(href); } catch (error) { return { why: (error as Error).message.slice(0, 200) || 'no answer', kind: error instanceof NotPublic ? 'inside' : 'silent' }; }
  if (answer.refused) return shut(`${url.hostname} lets no program read it`);
  if (!answer.ok) return shut(`HTTP ${answer.status}`);
  if (/html/i.test(answer.type) || (!answer.type && /^\s*</.test(answer.raw))) {
    const text = mainText(answer.raw);
    return text.length >= MIN_TEXT ? { ...pageFacts(answer.raw), text } : shut('the page holds hardly any text without its scripts');
  }
  if (!/^\s*(text\/|application\/(json|xml))/i.test(answer.type)) return shut(`it is a file of the kind ${answer.type.split(';')[0] || 'unknown'}`);
  return answer.raw.trim().length >= MIN_TEXT ? markdownPage(answer.raw, url.pathname.split('/').at(-1) || url.hostname) : shut('the page is nearly empty');
}
