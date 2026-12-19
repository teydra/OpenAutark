// "# Me": who an agent is, in three or four lines (resources/prompts/system.md) – its name and role, one line for who leads
// or does not, its job. A hire's SYSTEM.md is that text filled in, and the agent's own from then on. A file from before
// 19.12.2026 has no such head: the prompt puts it above what the file says, so the agent still reads its name once, and the
// file on disk stays as its owner wrote it. Only lines that are Autark's own old template text are left out of the reading.
// Owns: the head, the old template lines, the name line after a rename. Never: reads or writes a file.

import type { PromptTemplates } from '../context/templates.ts';
import type { Agent } from '../../shared/model/org.ts';
import { SYSTEM_TEMPLATE } from './standard.ts';
import { beginsWithMe } from './system-parts.ts';

type Templates = Pick<PromptTemplates, 'renderText'>;
export interface MeFacts { name: string; role: string; leads: boolean; job?: string }

/** The template filled in; '' when none is installed. */
export function meText(templates: Templates, facts: MeFacts): string {
  return templates.renderText(SYSTEM_TEMPLATE, { name: facts.name, role: facts.role.trim().replace(/\.$/, ''), leads: facts.leads ? 'yes' : '', job: facts.job?.trim() ?? '' });
}

/** The lines a hire's file began with before 19.12.2026, as Autark wrote them – an edited one is the agent's own and stays. */
const OLD_TEMPLATE_LINES: readonly RegExp[] = [
  /^In my first turn I write who I serve, what I do and what good work looks like here .*then delete this line\.$/,
  /^- This PC(?: \([^)]*\))? is my workplace: its files and apps, the browser with .* logins and the secrets catalog; how far I go on my own stands under "What .* and I agreed"\.$/,
  /^- Agreements with .*: none yet\.$/,
];

/** `text` without Autark's own old template lines and without a "##" heading that then has nothing below it. */
export function withoutOldTemplateLines(text: string): string {
  const all = text.trim().split('\n');
  const lines = all.filter((line) => !OLD_TEMPLATE_LINES.some((old) => old.test(line.trim())));
  if (lines.length === all.length) return text.trim();
  const empty = (at: number): boolean => {
    const next = lines.slice(at + 1).find((line) => line.trim());
    return next === undefined || /^##? /.test(next);
  };
  return lines.filter((line, at) => !(/^## /.test(line) && empty(at))).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** An agent's own part as the prompt reads it: a file of today's shape as it stands, an older one below the head. */
export function withMe(templates: Templates, own: string, facts: MeFacts): string {
  if (beginsWithMe(own)) return own.trim();
  return [meText(templates, facts), withoutOldTemplateLines(own)].filter(Boolean).join('\n\n');
}

/** `text` after a new name or role: the name line of "# Me" follows while it still stands as the app wrote it. */
export function renamedMe(templates: Templates, text: string, before: Pick<Agent, 'name' | 'role'>, after: Pick<Agent, 'name' | 'role'>): string {
  if (!beginsWithMe(text)) return text;
  const line = (who: Pick<Agent, 'name' | 'role'>) => meText(templates, { name: who.name, role: who.role ?? '', leads: false }).split('\n')[1] ?? '';
  const [old, now] = [line(before), line(after)];
  return old && now ? text.split('\n').map((item) => (item.trim() === old ? now : item)).join('\n') : text;
}
