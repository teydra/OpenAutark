// notes.get / notes.meta / notes.save: a chat's shared notes for the owner's window and phones ('chat' tier) and people in
// their own chats – one handler each (point 22, rpc/actor.ts): the owner opens every chat, a person only one they read
// (forbidden otherwise, no hint that it exists – notes/store.ts personOpens), and sees who changed them last from their side.
// Another CEO's own chat (rpc/actor.ts): the first CEO reads its notes by the chat's id and does not write them, a later one finds none.
// Last write wins (runtime/notes/store.ts); `baseVersion` is still accepted from older editors and ignored. The owner's changes are
// written as 'human', a person's under their id.
// Owns: these handlers and their parameter checks. Never: the store rules themselves.

import '../../../shared/api/methods-notes.ts'; // the method shapes (module augmentation)
import { NOTES_MAX_CHARS } from '../../../shared/model/notes.ts';
import { getNotes, notesMeta, openChat, personOpens, saveNotes } from '../../notes/store.ts';
import { actorOf, type Actor } from '../actor.ts';
import { id, input, onlyKeys, optNum, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

function chatOf(params: unknown): string {
  const o = input(params);
  onlyKeys(o, ['conversationId']);
  return id(o, 'conversationId');
}

function saveParams(params: unknown): { conversationId: string; text: string } {
  const o = input(params);
  onlyKeys(o, ['conversationId', 'text', 'baseVersion']);
  optNum(o, 'baseVersion', { min: 0 });
  return { conversationId: id(o, 'conversationId'), text: text(o, 'text', { max: NOTES_MAX_CHARS, allowEmpty: true, multiline: true }) };
}

/** The caller, once the chat's notes are open to them (see the header); `writes`: they change them. */
function opener(ctx: HandlerContext, conversationId: string, writes = false): Actor {
  const who = actorOf(ctx);
  if (who.person) personOpens(ctx.services, who.id, conversationId);
  else openChat(ctx.services, conversationId);
  if (writes) who.mayAct(conversationId);
  else if (who.others(conversationId)) who.reads(conversationId);
  return who;
}

/** The notes (or their meta) as `who` sees them. */
const seen = <T extends { updatedBy?: string }>(who: Actor, notes: T): T => (notes.updatedBy === undefined ? notes : { ...notes, updatedBy: who.view(notes.updatedBy) });

const PEOPLE = { agent: 'open', person: 'member' } as const;

export function register(table: HandlerTable): void {
  table.add('notes.get', { ...PEOPLE, params: {
    type: 'object',
    description: 'The chat\'s notes now (version 0 and empty text when nobody wrote any yet).',
    properties: { conversationId: { type: ['string', 'null'] } },
  } }, (params, ctx) => { const chat = chatOf(params); return seen(opener(ctx, chat), getNotes(ctx.services, chat)); });
  table.add('notes.meta', { ...PEOPLE, params: {
    type: 'object',
    description: 'The same without the text – whether the chat has notes (version > 0) and who changed them last.',
    properties: { conversationId: { type: ['string', 'null'] } },
  } }, (params, ctx) => { const chat = chatOf(params); return seen(opener(ctx, chat), notesMeta(ctx.services, chat)); });
  table.add('notes.save', { ...PEOPLE, params: {
    type: 'object',
    description: 'Replaces the text (last write wins); `baseVersion` is still accepted from older editors and ignored.',
    properties: { conversationId: { type: ['string', 'null'] }, text: { type: ['string', 'null'] }, baseVersion: { type: ['number', 'null'] } },
  } }, (params, ctx) => {
    const p = saveParams(params);
    const who = opener(ctx, p.conversationId, true);
    return seen(who, saveNotes(ctx.services, p.conversationId, p.text, who.id));
  });
}
