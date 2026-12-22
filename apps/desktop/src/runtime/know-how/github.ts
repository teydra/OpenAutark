// 2.1.113 (22.12.2026): GitHub as a source of its own in the outside search, asked live and without a login (its public API
// lets a PC search ten times a minute and read sixty lists an hour). Of the 387 web pages of the measurement none was on
// GitHub, and there lie the skills and tools other agents work with. Its search takes few words and finds the word "skill" in
// nearly everything, so a hit counts only when most of the subject's words stand in the repository's name, description or topics.
// Owns: the words asked, which repositories count, and what lies in one (its skills, its scripts). Never: a login, or judging a text.

import { matchedWords, queryWords } from '../library/rank.ts';
import { scriptFiles } from '../../shared/model/library.ts';
import type { AskPage } from './read.ts';

export interface Repo { name: string; url: string; stars: number; description: string }

const API = 'https://api.github.com';
const MAX_REPOS = 3;
/** Fewer stars: a repository nobody but its author has looked at. */
const MIN_STARS = 20;
const ASKED_WORDS = 4;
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
export async function findRepos(query: string, ask: AskPage): Promise<Repo[]> {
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
    return matchedWords(words, said) * 2 > words.length ? [{ name: row.full_name, url: row.html_url, stars, description: row.description ?? '' }] : [];
  }).sort((a, b) => b.stars - a.stars).slice(0, MAX_REPOS);
}

/** What a repository holds besides the text read: the addresses of its skills and how many script files; undefined when GitHub does not say. */
export async function repoHolds(url: URL, ask: AskPage): Promise<{ skills: string[]; scripts: number } | undefined> {
  const [owner, repo, kind, ref, ...rest] = url.pathname.split('/').filter(Boolean);
  if (!owner || !repo || (kind && kind !== 'tree')) return undefined;
  const at = ref ?? 'HEAD';
  const answer = await ask(`${API}/repos/${owner}/${repo}/git/trees/${at}?recursive=1`).catch(() => undefined);
  if (!answer?.ok) return undefined;
  const under = rest.length ? `${rest.join('/')}/` : '';
  let tree: Array<{ path?: string; type?: string }>;
  try { tree = (JSON.parse(answer.raw) as { tree?: typeof tree }).tree ?? []; } catch { return undefined; }
  const files = tree.flatMap((entry) => (entry.type === 'blob' && entry.path?.startsWith(under) ? [entry.path] : []));
  return {
    skills: files.filter((file) => /(?:^|\/)SKILL\.md$/i.test(file)).map((file) => `https://github.com/${owner}/${repo}/blob/${at}/${file}`),
    scripts: scriptFiles(files).length,
  };
}
