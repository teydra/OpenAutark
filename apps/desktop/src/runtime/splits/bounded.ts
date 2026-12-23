// How the results of many parts fit one text (runtime/splits/results.ts writes the words): each part's head whole, the answers
// sharing the room fairly, then the commands' output, then what each part did.
// 6.1.6 (measured: 60 parts that came back together, all marked as read, and not one answer in the text): where so many
// come back that an answer would get less than ANSWER_MIN, what I had asked and the pointer under each answer make room for
// the answers, and a part without room for even its head is named (tight).
// Owns: the fair share and what makes room for what. Never: reads a run or knows a split's status.

import { logHint, newestLines, type CommandEnd } from './commands.ts';

/** Characters of an answer below which its text gets tight; an answer that is shorter needs only its own length. */
const ANSWER_MIN = 400;
/** Of each part in a tight text: the room its answer keeps beside its head, and how long that head may be. */
const START_MIN = 100;
const HEAD_MAX = 1_000;
/** Before a part's digest (digest.ts) in the "Split results" block. */
export const DID_LEAD = 'What it did on the way:';

/** Characters per text so the sum stays within `budget`: short texts whole, the rest share what is left equally. */
export function fairShare(lengths: readonly number[], budget: number): number[] {
  const out = lengths.map(() => 0);
  const order = lengths.map((_, index) => index).sort((a, b) => lengths[a] - lengths[b]);
  let left = Math.max(0, Math.floor(budget));
  order.forEach((index, n) => {
    out[index] = Math.min(lengths[index], Math.floor(left / (order.length - n)));
    left -= out[index];
  });
  return out;
}

/** `text` within `keep` characters; a cut text ends with how much was left out and `pointer`; '' when not even that fits. */
function cutTo(text: string, keep: number, pointer?: string): string {
  if (text.length <= keep) return text;
  const note = (left: number) => `… [${left} more characters${pointer ? ` – ${pointer}` : ''}]`;
  const head = keep - note(text.length).length - 1;
  if (head < 0) return '';
  return `${text.slice(0, head).trimEnd()}\n${note(text.length - head)}`;
}

/** What a part did within `room` characters (digest.ts partDigest): its newest steps; '' when none fits. */
export type Did = (room: number) => string;

/** One part of a bounded text: its fixed head line(s), what was asked of it, how the commands it left stand, its body (cut when needed) and what it did, beside the body. */
interface PartText { idx: number; head: string; asked?: string; ends?: readonly CommandEnd[]; body: string; pointer?: string; did?: Did }
/** The parts of one group (`group`: its id). */
export interface Section { group: string; head?: string; parts: PartText[] }

/** A command's line, and under it what is shown of its output. */
export const endLines = (ends: readonly CommandEnd[] = [], tails: readonly string[] = ends.map((end) => end.tail)): string[] => ends.flatMap((end, index) => [end.line, ...(tails[index] ? [tails[index]] : [])]);

/** lead + sections, with what is shown of each part's answer, of each command's output (all parts' in one row) and of what each part did. */
function joined(lead: string, sections: readonly Section[], bodies: readonly string[] = [], tails: readonly string[] = [], did: readonly string[] = []): string {
  let at = 0;
  let end = 0;
  return [lead, ...sections.flatMap((section) => [...(section.head ? [section.head] : []), ...section.parts.flatMap((part) => {
    const n = at++;
    return [part.head, ...(part.asked ? [part.asked] : []), ...endLines(part.ends, (part.ends ?? []).map(() => tails[end++] ?? '')), bodies[n] ?? '', ...(did[n] ? [DID_LEAD, did[n]] : [])];
  })])].join('\n');
}

/**
 * Many parts at once: what I had asked and the pointer under each answer go, one line in the lead stands for them. The
 * commands' lines get a third of the text; one without room there is not seen (commands.ts seen), so the next turn has it.
 * Should the heads with the first words of each answer be too much, the last parts go and the lead names them.
 */
function tight(lead: string, sections: readonly Section[], limit: number): { lead: string; sections: Section[] } {
  const group = sections.length === 1 ? JSON.stringify(sections[0].group) : '<its group>';
  const top = `${lead}\nSo many results came back at once that only the start of each stands here, without what I had asked. One whole, with what I had asked: agents.split_results {"group":${group},"part":<its number>}.`;
  const gone = (section: Section, idx: number) => `#${idx} and the ended ones after it in group ${section.group}`;
  const NO_ROOM = 'Not even a line had room here for these parts, which I read there: ';
  let lines = Math.floor(limit / 3);
  let room = limit - top.length - NO_ROOM.length - 2 - sections.reduce((sum, section) => sum + gone(section, 1_000).length + 2, 0);
  const left: string[] = [];
  const kept = sections.flatMap((section): Section[] => {
    room -= (section.head?.length ?? 0) + 1;
    const parts: PartText[] = [];
    for (const { asked: _asked, pointer: _pointer, ...part } of section.parts) {
      const head = cutTo(part.head, HEAD_MAX); // one endless reason of a failed part hides neither it nor the parts after it
      room -= head.length + 2 + Math.min(part.body.length, START_MIN);
      if (room < 0) { left.push(gone(section, part.idx)); break; }
      const ends = part.ends?.filter(({ line }) => { lines -= line.length + 1; return lines >= 0 && line.length < room && (room -= line.length + 1) >= 0; });
      parts.push({ ...part, head, ends });
    }
    return parts.length ? [{ ...section, parts }] : [];
  });
  return { lead: left.length ? `${top}\n${NO_ROOM}${left.join('; ')}.` : top, sections: kept };
}

/**
 * lead + sections, every head and every command's line whole, the bodies sharing what is left of `limit` fairly. The
 * commands' output shares only the room the bodies left, and what the parts did only what that left: neither shortens a
 * body. Where the bodies would get next to nothing, the rest makes room for them (tight).
 */
export function renderBounded(lead: string, sections: readonly Section[], limit: number): string {
  const parts = sections.flatMap((section) => section.parts);
  const shares = fairShare(parts.map((part) => part.body.length), limit - joined(lead, sections).length);
  if (parts.every((part, index) => shares[index] >= Math.min(part.body.length, ANSWER_MIN))) return filled(lead, sections, limit);
  const less = tight(lead, sections, limit);
  return filled(less.lead, less.sections, limit);
}

function filled(lead: string, sections: readonly Section[], limit: number): string {
  const all = sections.flatMap((section) => section.parts);
  const flat = all.flatMap((part) => part.ends ?? []);
  const share = (hint: string) => {
    const top = hint ? `${lead}\n${hint}` : lead;
    const shares = fairShare(all.map((part) => part.body.length), limit - joined(top, sections).length);
    const bodies = all.map((part, index) => cutTo(part.body, shares[index], part.pointer));
    const rooms = fairShare(flat.map(({ tail }) => (tail ? tail.length + 1 : 0)), limit - joined(top, sections, bodies).length);
    return { top, bodies, tails: flat.map(({ tail }, index) => newestLines(tail, Math.max(0, rooms[index] - 1))) };
  };
  let fit = share('');
  const hint = logHint(flat.filter((end, index) => fit.tails[index] !== end.tail));
  if (hint) { // it takes room of its own: no answer that was whole gets cut for it, and no part drops out at the end
    const hinted = share(hint);
    const fits = joined(hinted.top, sections, hinted.bodies, hinted.tails).length <= limit;
    if (fits && all.every((part, index) => hinted.bodies[index] === part.body || fit.bodies[index] !== part.body)) fit = hinted;
  }
  const { top, bodies, tails } = fit;
  const text = joined(top, sections, bodies, tails);
  if (text.length > limit) return `${text.slice(0, limit - 1)}…`; // an end this cuts off is not seen (commands.ts seen): the next turn has it
  const around = DID_LEAD.length + 2; // its lead and the two line breaks
  const wanted = all.map((part) => {
    const whole = part.did?.(limit).length ?? 0;
    return whole ? around + whole : 0;
  });
  const rooms = fairShare(wanted, limit - text.length);
  return joined(top, sections, bodies, tails, all.map((part, index) => (rooms[index] > around ? part.did?.(rooms[index] - around) ?? '' : '')));
}
