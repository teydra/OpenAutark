// The parts of an agent's SYSTEM.md, found by their headings. Today's file is one part, "# Me" (resources/prompts/system.md).
// Files from before 19.12.2026 hold an own "# How I work" on top, "## My role" (older still: "## Your role") and
// "## What I have here". org/hire.ts, org/me.ts, onboarding and the readers of an agent's own text (a voice call's brief, a
// hire's result) share these rules.
// Owns: the heading names and the split of those parts. Never: reads files or decides what an agent may change.

const ROLE_HEADING = '## My role';
const ROLE_HEADINGS: readonly string[] = [ROLE_HEADING, '## Your role'];
export const HAVE_HEADING = '## What I have here';
/** The shipped part on how every agent works (resources/prompts/work.md begins with it); on top of a SYSTEM.md it is the agent's own version. */
export const WORK_HEADING = '# How I work';
/** Who I am: the one heading of a SYSTEM.md today. */
export const ME_HEADING = '# Me';

/** True for the role heading line, the current form or the older one. */
export function isRoleHeading(line: string): boolean {
  return ROLE_HEADINGS.includes(line.trim());
}

/** The line index where the agent's own part begins ("# Me" or the role heading), or -1. */
function ownPartAt(lines: readonly string[]): number {
  return lines.findIndex((line) => line.trim() === ME_HEADING || isRoleHeading(line));
}

/** True when the text begins with "# Me": a file of today's shape. */
export function beginsWithMe(text: string): boolean {
  return text.trim().split('\n', 1)[0]?.trim() === ME_HEADING;
}

/**
 * What an agent is there for, in its own words: its role part in a file from before 19.12.2026, else its "# Me" from
 * "My job:" on (all of it once the agent has put it another way); '' when the text has neither.
 */
export function jobOf(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const role = lines.findIndex(isRoleHeading);
  const at = role >= 0 ? role : lines.findIndex((line) => line.trim() === ME_HEADING);
  if (at < 0) return '';
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => /^#{1,2}\s/.test(line));
  const body = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
  return (role < 0 ? /^My job: ([\s\S]*)$/m.exec(body)?.[1] ?? body : body).trim();
}

/** True when the text has a "## What I have here" part. */
export function hasHavePart(text: string): boolean {
  return text.split('\n').some((line) => line.trim() === HAVE_HEADING);
}

/**
 * A SYSTEM.md split into the agent's own "# How I work" (when the file begins with it: up to "# Me" or the role heading, or
 * all of it without one) and the rest; `how` is '' for a file that does not begin with it.
 */
export function ownHowIWork(text: string): { how: string; rest: string } {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
  if (lines[0]?.trim() !== WORK_HEADING) return { how: '', rest: text.trim() };
  const at = ownPartAt(lines);
  if (at < 0) return { how: lines.join('\n'), rest: '' };
  return { how: lines.slice(0, at).join('\n').trim(), rest: lines.slice(at).join('\n').trim() };
}
