// 2.1.113: GitHub as a source of its own in the outside search, asked without a login (ten searches a minute, sixty lists an
// hour): the skills other agents work with lie there, and the web search showed none of them. It takes few words and finds the word
// "skill" in nearly everything, so a hit counts only when most of the subject's words stand in its name, description or topics.
// Owns: the words asked, which repositories count, and what lies in one (its skills, its scripts). Never: a login, or judging a text.

import { matchedWords, queryWords } from '../library/rank.ts';
import { scriptFiles } from '../../shared/model/library.ts';
import type { Found } from './order.ts';
import { githubFiles, type AskPage } from './read.ts';

const API = 'https://api.github.com';
const MAX_REPOS = 3;
/** Fewer stars: a repository nobody but its author has looked at. */
const MIN_STARS = 20;
const ASKED_WORDS = 4;
const MAX_SKILLS = 15;
/** Words of a question that say nothing about its subject. */
const FILLER = new Set(('how why what best practices good better common mistakes mistake errors tips guide checklist professional professionals experts people actually really without before after right '
  + 'write writing make making create creating build building fix keep get stop avoid use step way ways small new first '
  + 'fehler häufige tipps richtig schreiben erstellen machen bauen besser gute guten vorgehen aufbau').normalize('NFKD').replace(/[̀-ͯ]/g, '').split(' '));

/** The subject of a question in at most four words: what stands before its first colon or comma, without the filler. */
export function subjectWords(query: string): string[] {
  const words = (text: string): string[] => queryWords(text, 20).filter((word) => word.length > 2 && !FILLER.has(word));
  const subject = words(query.split(/[:,;]/)[0]);
  return (subject.length >= 2 ? subject : words(query)).slice(0, ASKED_WORDS);
}

type RepoRow = { full_name?: string; html_url?: string; description?: string | null; stargazers_count?: number; topics?: string[]; archived?: boolean };

/** Repositories with a skill about the question's subject, most stars first; none when GitHub does not answer or nothing fits. */
export async function findRepos(query: string, ask: AskPage): Promise<Found[]> {
  const words = subjectWords(query);
  if (words.length < 2) return [];
  const asked = `${words.join(' ')} skill in:name,description,topics,readme`;
  const answer = await ask(`${API}/search/repositories?q=${encodeURIComponent(asked)}&per_page=20`);
  if (!answer.ok) return [];
  const { items } = JSON.parse(answer.raw) as { items?: RepoRow[] };
  return (items ?? []).flatMap((row) => {
    const stars = row.stargazers_count ?? 0;
    if (!row.full_name || !row.html_url || row.archived || stars < MIN_STARS) return [];
    const said = `${row.full_name} ${row.description ?? ''} ${(row.topics ?? []).join(' ')}`;
    return matchedWords(words, said) * 2 > words.length ? [{ title: row.full_name, url: row.html_url, snippet: row.description ?? '', stars }] : [];
  }).sort((a, b) => b.stars - a.stars).slice(0, MAX_REPOS);
}

/** What a repository holds besides the text read, as lines for the agent: its skills, and that its scripts are a program; none when GitHub does not say. */
export async function repoLines(url: URL, ask: AskPage): Promise<string[]> {
  const [owner, repo, kind, ref = 'HEAD', ...rest] = url.pathname.split('/').filter(Boolean);
  if (!githubFiles(url) || (kind && kind !== 'tree')) return [];
  const under = rest.length ? `${rest.join('/')}/` : '';
  try {
    const { tree = [] } = JSON.parse((await ask(`${API}/repos/${owner}/${repo}/git/trees/${ref}?recursive=1`)).raw) as { tree?: Array<{ path?: string; type?: string }> };
    const files = tree.flatMap((entry) => (entry.type === 'blob' && entry.path?.startsWith(under) ? [entry.path] : []));
    const skills = files.filter((file) => /(?:^|\/)SKILL\.md$/i.test(file)).map((file) => `- https://github.com/${owner}/${repo}/blob/${ref}/${file}`);
    const scripts = scriptFiles(files).length, more = skills.length - MAX_SKILLS;
    return [
      ...(skills.length > 1 ? [`Skills in it (knowledge.open reads one):\n${skills.slice(0, MAX_SKILLS).join('\n')}${more > 0 ? `\n- … ${more} more` : ''}`] : []),
      ...(scripts ? [`It holds ${scripts} file${scripts === 1 ? '' : 's'} beyond plain text: a stranger's program, which I read before I keep or run any of it.`] : []),
    ];
  } catch { return []; }
}
