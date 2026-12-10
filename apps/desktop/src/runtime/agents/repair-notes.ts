// What my next turn reads about an ask block of mine that became nothing (web-genui §7.5).
// Owns: the repair notes of a text with ```ui blocks. Never: posts, or reads fences or <chat> tags by a rule of its own –
// blocks come from shared/blocks/parse.ts, <chat> blocks from chat-out.ts chatBlocks.

import { askProblem, becomesTodo, specFor, type UiBlock } from '../../shared/blocks/catalog.ts';
import { parseMessage, textOutsideBlocks } from '../../shared/blocks/parse.ts';
import { chatBlocks } from './chat-out.ts';

/**
 * Repair notes for invalid ask blocks: a human task would otherwise be lost, so the host appends e.g.
 * `[ui-error block "thumb" (2nd block): "options" missing in choice] I send that block again, fixed.`
 * to the agent's next turn. B-076: the block is named by its "id" (else its question or title) and counted from 1
 * – a bare 0-based index made an agent resend the wrong block. Display-block errors produce no note.
 * 04.12.2026 (A3 rule 3): an ask block that would become the person's to-do without its question and context
 * (catalog.ts askProblem, read against the text around it where it is posted) is invalid too – no to-do is made of it
 * (runtime/tasks/human.ts ingestBlocks), and this note says what it lacks.
 */
export function repairNotesOf(body: string): string[] {
  const { blocks, around } = chatBlocks(body, { final: true });
  const outside = around.map(textOutsideBlocks).filter(Boolean).join('\n\n'); // posted as one text
  const broken: string[] = [];
  const lacking: string[] = [];
  let count = 0; // block numbers run on through the whole text, as I wrote it
  const read = (text: string, context: string): void => {
    let here = 0;
    for (const part of parseMessage(text)) {
      if (part.kind !== 'ui' && part.kind !== 'app') continue;
      const index = count + here++;
      if (part.kind !== 'ui') continue;
      const { result } = part;
      if (!result.ok) {
        if (result.ask) broken.push(repairNote(blockName(result.source), index, result.type, result.error));
      } else if (specFor(result.block.type)?.kind === 'ask' && becomesTodo(result.block)) {
        const problem = askProblem(result.block, context);
        if (problem) lacking.push(repairNote(nameOf(result.block), index, result.block.type, problem));
      }
    }
    count += here;
  };
  around.forEach((text, at) => {
    read(text, outside);
    const block = blocks[at];
    if (block) read(block.body, textOutsideBlocks(block.body)); // a <chat> block is posted on its own
  });
  return [...broken, ...lacking];
}

/** The repair note for block number `index` (from 0), named by `name` when it has one. */
function repairNote(name: string | undefined, index: number, type: string | undefined, error: string): string {
  return `[ui-error block ${name ? `${name} ` : ''}(${ordinal(index + 1)} block${name ? '' : `, ${type ?? 'ask'}`}): ${error}] I send that block again, fixed.`;
}

/** A name as a note quotes it. */
const quoted = (name: string): string => `"${name.length > 60 ? `${name.slice(0, 59)}…` : name}"`;

/** A valid block's "id", else its question or title, quoted. */
function nameOf(block: UiBlock): string | undefined {
  const value = [block.id, block.question, block.title].find((item) => typeof item === 'string' && item.trim()) as string | undefined;
  return value ? quoted(value.trim()) : undefined;
}

/** A failed block's "id" (else its question or title) from its source, quoted – also when its JSON does not parse. */
function blockName(source: string): string | undefined {
  for (const key of ['id', 'question', 'title']) {
    const match = new RegExp(`(?<![\\w-])["'“„]?${key}["'”“]?\\s*[:=]\\s*(?:"([^"\\n]{1,80})|'([^'\\n]{1,80})|[“„”]([^”“\\n]{1,80}))`).exec(source);
    const value = (match?.[1] ?? match?.[2] ?? match?.[3])?.trim();
    if (value) return quoted(value);
  }
  return undefined;
}

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}
