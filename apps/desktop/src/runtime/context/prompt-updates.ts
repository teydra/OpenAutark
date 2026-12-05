// Owns: following shipped prompt revisions for global overrides and one durable review request per edited default.
// B-080: the team's reviewer (its manager, else the top agent) gets the offer on the PC it runs on – when it is at home
// on another CEO PC, this PC offers nothing, so one agent reviews a synced prompt.
// Einfach-Runde 2 point 13: the one place for "a default changed under an edited copy" – also the standard's "# How I
// work" under an agent's own one in its SYSTEM.md (tellOwnWays; the old comment, checksum and swap in every SYSTEM.md went
// in round Schlank). Both texts are kept once under <data>/prompts/updates (a synced folder, and rebuilt here from the
// shipped resources and the kv record of the last default when missing).
// Never: overwrites customized prompts, calls a model directly, or puts custom text or secret values in references.

import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Paths, RuntimeServices } from '../contracts.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { readText, writeAtomic } from '../root/text-doc.ts';
import { KvRepo } from '../store/kv.ts';
import { cleanTemplate, OVERRIDABLE, OVERRIDE_MAX_BYTES, PromptTemplates, type PromptName } from './templates.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { standardHow, standardName } from '../org/standard.ts';
import { ownHowIWork } from '../org/system-parts.ts';

type Services = Pick<RuntimeServices, 'db' | 'clock' | 'paths' | 'org' | 'wakes' | 'log'>;
interface DefaultState { text: string; offered?: string }
const NS = 'prompt-defaults';
const revision = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Keeps the full shipped text at a stable readable path, outside the active prompt overrides. */
export function promptUpdateReference(paths: Pick<Paths, 'data'>, name: PromptName, text: string): string {
  const cleaned = cleanTemplate(text);
  const file = path.join(paths.data, 'prompts', 'updates', `${name}-${revision(cleaned)}.md`);
  writeAtomic(file, `${cleaned}\n`);
  return file;
}

/**
 * Einfach-Runde 2 point 13: the standard's "# How I work" of a kind (`name`: standard-agent / standard-manager) changed
 * from `before` to `after` – the agents of that kind whose SYSTEM.md begins with their own "# How I work" (it stands
 * instead of the standard, so the change does not reach them by itself) hear it once, with both texts as references in
 * prompts/updates (promptUpdateReference – the one store for "a default changed under an edited copy"). An agent at home
 * on another PC hears it there.
 */
function tellOwnWays(s: Services, name: PromptName, before: string, after: string): void {
  if (name !== 'standard-agent' && name !== 'standard-manager') return;
  const active = s.org.list().filter((agent) => agent.archivedAt === undefined);
  const own = (id: string): boolean => { try { return ownHowIWork(s.org.instructions(id)).how !== ''; } catch { return false; } };
  const told = active.filter((agent) => standardName(kindOf(agent, active)) === name && !homeElsewhere(s, agent.id) && own(agent.id));
  if (!told.length) return;
  const was = promptUpdateReference(s.paths, name, before);
  const now = promptUpdateReference(s.paths, name, after);
  for (const agent of told) {
    s.wakes.wake({
      agentId: agent.id, reason: 'review', coalesceKey: `standard-update:${agent.id}:${revision(after)}`,
      note: [
        `The team's standard "# How I work" for agents like me changed with this release. My SYSTEM.md begins with my own "# How I work", which stands instead of it, so the change does not reach me by itself.`,
        `Before: ${was}`, `Now: ${now}`,
        'I compare the two and take into my own text what helps my work, keeping what is mine; when nothing helps, I leave it as it is.',
      ].join('\n'),
      origin: { source: `system-prompt:${name}`, label: `Standard update: ${name}` },
    });
  }
}

/** Runtime start: ordinary defaults follow the release; edited global prompts go to the team's manager for review. */
export function reviewPromptOverrides(s: Services): void {
  const state = new KvRepo(s.db);
  const shippedPrompts = new PromptTemplates(() => path.join(s.paths.resources, 'prompts'), () => s.log);
  for (const name of OVERRIDABLE) {
    try {
      const shipped = readText(path.join(s.paths.resources, 'prompts', `${name}.md`), { maxBytes: OVERRIDE_MAX_BYTES });
      if (shipped.kind === 'missing') continue;
      if (shipped.kind !== 'ok') throw new Error(`Shipped prompt is ${shipped.problem}.`);
      let text = cleanTemplate(shipped.text);
      if (name === 'standard-agent' || name === 'standard-manager') {
        const { how, rest } = ownHowIWork(text);
        // Keep the references and migrated defaults complete and offline, with the original placeholders.
        if (how) text = [standardHow(shippedPrompts, name === 'standard-manager' ? 'manager' : 'worker'), rest].filter(Boolean).join('\n\n');
      }
      if (!text) continue;
      const previous = state.get<DefaultState>(NS, name);
      const ownFile = path.join(s.paths.data, 'prompts', `${name}.md`);
      const own = readText(ownFile, { maxBytes: OVERRIDE_MAX_BYTES });
      if (own.kind === 'problem') throw new Error(`Own prompt is ${own.problem}.`);
      const custom = own.kind === 'ok' ? cleanTemplate(own.text) : '';
      if (!custom || custom === text || custom === previous?.text) {
        // An untouched copy of an older shipped file is still a default, even when its comments or line ends differ.
        if (custom && custom !== text) writeAtomic(ownFile, `${text}\n`);
        s.db.tx(() => {
          if (previous?.text && previous.text !== text) tellOwnWays(s, name, previous.text, text);
          state.set(NS, name, { text, ...(previous?.offered ? { offered: previous.offered } : {}) }, s.clock.now());
        });
        continue;
      }
      const hash = revision(text);
      // An edit made against the already-observed release is intentional, not a new default to review.
      if (previous?.text === text || previous?.offered === hash) continue;
      const active = s.org.list().filter((agent) => agent.archivedAt === undefined);
      const reviewer = managerAgent(active) ?? active.find((agent) => !agent.managerId) ?? active[0];
      // Without a recipient nothing was offered; retry at the next runtime start. B-080 review: a reviewer at home on
      // another CEO PC gets the offer from that PC, so no colleague here reviews the same synced prompt beside it.
      if (!reviewer || homeElsewhere(s, reviewer.id)) continue;
      const reference = promptUpdateReference(s.paths, name, text);
      const note = [
        `Autark has a new default system prompt: ${name}. My team's version was customized and has been kept unchanged.`,
        `I review it with my current configured model: I read the complete current file at ${ownFile} and the new default at ${reference}.`,
        'I choose whether to replace the custom file with the new default, adapt the current version using it as a reference while preserving custom agreements, or keep the current version. I make the useful change directly and briefly record my decision.',
        'tools.find / tools.call find any tools I need.',
      ].join('\n');
      s.db.tx(() => {
        s.wakes.wake({
          agentId: reviewer.id, reason: 'review', note,
          coalesceKey: `prompt-update:${name}:${hash}`,
          origin: { source: `system-prompt:${name}`, label: `System prompt update: ${name}` },
        });
        state.set(NS, name, { text, offered: hash }, s.clock.now());
      });
    } catch (error) {
      s.log.warn('system prompt update not reviewed', { name, error: String(error) });
    }
  }
}
