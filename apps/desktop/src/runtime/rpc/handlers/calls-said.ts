// RPC handlers: what spoken words ask for (runtime/calls). calls.auto finds the chat for the bubble's Auto call, calls.said
// reads the words after "Hey Autark". calls.ts registers both and hands in its callDevice, the check for the person's own
// window or device; nothing here imports calls.ts back.
// Owns: the params of these two methods. Never: the reading itself (calls/auto-target.ts, calls/spoken-command.ts).

import { isMeeting } from '../../../shared/model/meeting.ts';
import { isPrivatePhoneCall } from '../../../shared/text/chat-names.ts';
import { isHidden } from '../../chat/summaries.ts';
import { autoCall } from '../../calls/auto-target.ts';
import { saidAfter } from '../../calls/spoken-after.ts';
import { closingModel } from '../../calls/spoken-closing.ts';
import { spokenCommand } from '../../calls/spoken-command.ts';
import { afterModel, nameModel, spokenModel, type ReadSpoken } from '../../calls/spoken-model.ts';
import { isNamed } from '../../calls/spoken-name.ts';
import { callLogOf } from '../../calls/wiring.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { actorOf, readerDevice } from '../actor.ts';
import { bad, input, oneOf, optBool, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

// The sidebar omits meetings by design. Add only meetings, not other hidden chats; actor.listed
// checks invitations (including which CEO the human seat belongs to). Phone calls stay on the phone.
function voiceChats(ctx: HandlerContext) {
  return actorOf(ctx).listed(ctx.services.chats.list({ includeHidden: true }).filter((chat) =>
    chat.archivedAt === undefined && (isMeeting(chat.settings) ? !isPrivatePhoneCall(chat.settings) : !isHidden(chat))));
}

export function registerSaid(table: HandlerTable, callDevice: (ctx: HandlerContext) => unknown): void {
  // CEO 15.12.2026 (#83): the bubble's Auto call – the chat the spoken words pick, the words posted there (calls/auto-target.ts).
  table.add('calls.auto', { agent: 'person', params: {
    type: 'object',
    description: 'The bubble\'s Auto call: the chat the spoken words pick (an agent, a group, a meeting room), the words posted there as the person\'s quiet line, except in a room; null when nothing is picked (the device asks back or calls the chat it shows).',
    properties: { words: { type: ['string', 'null'], maxLength: 4000 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    callDevice(ctx); // the person's own window or device only
    const words = text(input(params), 'words', { max: 4000, multiline: true }).trim();
    if (!words) bad('words', 'the spoken words');
    const running = new Set(callLogOf(ctx.services)?.running().map((call) => call.conversationId) ?? []);
    return (await autoCall(ctx.services, words, voiceChats(ctx), running, readerDevice(ctx), whileHere(ctx.services.db))) ?? null;
  });
  // Stanislaus, 22.12.2026: what the words after "Hey Autark" ask for (calls/spoken-command.ts); it only reads, the phone acts.
  table.add('calls.said', { agent: 'person', params: {
    type: 'object',
    description: 'What the words after "Hey Autark" ask for: a chat to call, a meeting to join, a finished request (the end word was said), a note (something to note, to do or to pass on; sent once the person stays quiet), stop, a question back, or more (nothing sure yet, listen on). final: the person has been quiet for long. asked: the question back these words answer, with the text it was about. places: the caller can send to a chat or a task, so the answer names it, and the time of a reminder. unsure: only says whether the words begin with a "Hey Autark" that was written down wrong. doubt: the phone could not make out its name in these words, which start where the take does; the answer says in meant whether they are for it, and names a deed only with a yes. called: the phone knows its name by the sound, but these words, which start where the take does, hold only what a recognizer made of it; it is left out of the answer. locked: anybody may have spoken, so a request or a note that asks for something risky or strange comes with hold and waits for the person. amid: somebody is still speaking, so the words are cut off somewhere and an order may stand in the middle of them. after: the line the phone said before these words, without a new "Hey Autark"; when they do not go on with it, the answer is other. moonwalk: can start a personal job after a clear wake. tasksDestination: the phone can route an explicit Tasks order independently of its selected chat. closingOnly: read a finished mic dictation only for an order at its end. draft: an unchanged draft was visible throughout this mic dictation. Nothing is started or posted.',
    properties: {
      words: { type: ['string', 'null'], maxLength: 20000 },
      final: { type: ['boolean', 'null'] },
      asked: { type: ['object', 'null'], properties: {
        action: { type: 'string', enum: ['call', 'join', 'tell'] },
        among: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 128 } },
        chatRefs: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 128 } },
        names: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 1000 } },
        text: { type: ['string', 'null'], maxLength: 20000 },
      }, additionalProperties: false },
      places: { type: ['boolean', 'null'] },
      unsure: { type: ['boolean', 'null'] },
      doubt: { type: ['boolean', 'null'] },
      called: { type: ['boolean', 'null'] },
      locked: { type: ['boolean', 'null'] },
      amid: { type: ['boolean', 'null'] },
      moonwalk: { type: ['boolean', 'null'] },
      tasksDestination: { type: ['boolean', 'null'] },
      closingOnly: { type: ['boolean', 'null'] },
      draft: { type: ['boolean', 'null'] },
      after: { type: ['string', 'null'], maxLength: 200 },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    callDevice(ctx); // the person's own window or device only
    const o = input(params);
    const words = text(o, 'words', { max: 20_000, multiline: true });
    if (optBool(o, 'unsure')) return { kind: 'named', named: await isNamed(words, nameModel(ctx.services)) };
    const back = o.asked ? input(o.asked) : undefined;
    const about = back?.text ? text(back, 'text', { max: 20_000, multiline: true }) : '';
    // Keep every slot in the question, even an empty one: the order was spoken aloud.
    const choices = (values: unknown): string[] => Array.isArray(values) ? values.map((entry) => typeof entry === 'string' ? entry : '') : [];
    const asked = back ? {
      action: oneOf(back, 'action', ['call', 'join', 'tell'] as const),
      among: choices(back.among),
      ...(back.names !== undefined ? { names: choices(back.names) } : {}),
      ...(back.chatRefs !== undefined ? { chatRefs: choices(back.chatRefs) } : {}),
      ...(about ? { text: about } : {}),
    } : undefined;
    const running = new Set(callLogOf(ctx.services)?.running().map((call) => call.conversationId) ?? []);
    const after = optText(o, 'after', { max: 200 });
    const read = (model: ReadSpoken) => spokenCommand(ctx.services, { words, ...(o.moonwalk != null ? { moonwalk: optBool(o, 'moonwalk') === true && !after } : {}), tasksDestination: optBool(o, 'tasksDestination') ?? false, closingOnly: optBool(o, 'closingOnly') ?? false, draft: optBool(o, 'draft') ?? false, final: optBool(o, 'final') ?? false, places: optBool(o, 'places') ?? false, doubt: optBool(o, 'doubt') ?? false, called: optBool(o, 'called') ?? false, locked: optBool(o, 'locked') ?? false, amid: optBool(o, 'amid') ?? false, ...(asked ? { asked } : {}) }, voiceChats(ctx), running, model, closingModel(ctx.services));
    const model = spokenModel(ctx.services);
    return after ? saidAfter(after, words, afterModel(ctx.services), model, read) : read(model);
  });
}
