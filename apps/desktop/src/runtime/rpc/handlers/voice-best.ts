// RPC voice.best (2.1.114, owner 20.12.2026: a take ended with Stop gets the hearing model's text in the field too): the page
// shows the plain service's words at once, uploads the take and asks here for the better ones (voice/retake.ts best). The line
// sent with the take later finds the same hearing. Registered from handlers/app.ts, for every device that may dictate.
// Owns: the param check and whose use of a plan it is (the person's dictation, or an agent's own). Never: hears anything itself, bills a pay-per-use key, or fails a dictation: without better words the
// answer is empty and the plain ones stay.

import '../../../shared/api/methods-voice-best.ts'; // the method shape (module augmentation)
import { cleanFrom } from '../../../shared/voice/spoken-from.ts';
import { retakeOf } from '../../voice/retake.ts';
import { actorOf } from '../actor.ts';
import { bad, fileId, input, optText } from '../params.ts';
import type { HandlerTable } from '../table.ts';

/** The longest plain transcript of one take: two hours of speech (voice/hear-pieces.ts HEAR_LONGEST_MS) are about 110,000 characters. */
const TEXT_MAX = 200_000;
const TYPED_MAX = 2_000;

export function register(table: HandlerTable): void {
  table.add('voice.best', { agent: 'open', params: {
    type: 'object',
    description: 'The hearing model\'s words for an uploaded take whose plain transcript (`text`) stands in a text field, with its notes and speakers beside it (`marks`); an empty answer: the plain text stays (`missed`: it could not be heard here now). `typed`: what the person typed around the take (≤ 2000 chars); `from`: where and with what it was recorded, and how long its pauses really were.',
    properties: {
      fileId: { type: ['string', 'null'], maxLength: 128 },
      text: { type: ['string', 'null'], maxLength: TEXT_MAX },
      chatId: { type: ['string', 'null'], maxLength: 128 },
      typed: { type: ['string', 'null'], maxLength: TYPED_MAX },
      from: { type: ['object', 'null'] },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const file = fileId(o, 'fileId');
    const fast = optText(o, 'text', { max: TEXT_MAX, multiline: true }) ?? bad('text', 'the take\'s plain transcript');
    const conversationId = optText(o, 'chatId', { max: 128 });
    const typed = optText(o, 'typed', { max: TYPED_MAX, multiline: true, allowEmpty: true });
    const from = cleanFrom(o.from);
    const best = await retakeOf(ctx.services)?.best(file, {
      fast, ...(actorOf(ctx).agent ? {} : { use: 'dictation' as const }), ...(conversationId ? { conversationId } : {}), ...(typed ? { typed } : {}), ...(from ? { from } : {}),
    });
    if (!best?.better) return best?.missed ? { missed: true } : {};
    return { text: best.better.text, ...(best.better.marks ? { marks: best.better.marks } : {}) };
  });
}
