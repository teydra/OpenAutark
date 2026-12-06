// RPC handlers: the media library – list/search media of all chats or one chat (by name, description and
// tags), set the description/tags of a stored file, (R41) a row's thumbnail, and (MM6) what still uses a file and deleting it.
// Owns: param checks and scope rules (media.list, media.describe and media.thumb: owner + devices with the 'chat'
// capability – a paired phone is the owner's own device; descriptions are data, not instructions, and are
// always authored by the human; media.uses and media.delete: owner only).
// Never: media logic (MediaService via extras.media) or file bytes.

import { HUMAN_ID } from '../../../shared/ids.ts';
import type { MediaFilter, MediaKind, MediaPatch } from '../../../shared/model/media.ts';
import { bad, fileId, input, onlyKeys, optId, optIds, optNum, optOneOf, optStrings, optText } from '../params.ts';
import type { HandlerTable } from '../table.ts';

const MEDIA_KINDS: readonly MediaKind[] = ['image', 'audio', 'video', 'document', 'other'];

/** `fileIds`: up to 100 stored-file ids (fileId's shape, checked one by one). */
function fileIdList(o: Record<string, unknown>): string[] {
  const value = o.fileIds;
  if (!Array.isArray(value) || value.length > 100) bad('fileIds', 'a list of at most 100 file ids');
  return [...new Set(value.map((entry) => fileId({ fileId: entry })))];
}

export function register(table: HandlerTable): void {
  table.add('media.list', { agent: 'open', params: {
    type: 'object',
    description: 'Media of all chats or one chat, newest first; `text` searches name, description and tags.',
    properties: {
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      fileIds: { type: ['array', 'null'] },
      kind: { type: 'string', enum: ['other', 'image', 'video', 'audio', 'document', null] },
      text: { type: ['string', 'null'], maxLength: 200 },
      limit: { type: ['integer', 'null'], minimum: 1, maximum: 500 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const filter: MediaFilter = {};
    const conversationId = optId(o, 'conversationId');
    if (conversationId) filter.conversationId = conversationId;
    const fileIds = o.fileIds === undefined || o.fileIds === null ? undefined : fileIdList(o);
    if (fileIds) filter.fileIds = fileIds;
    const kind = optOneOf(o, 'kind', MEDIA_KINDS);
    if (kind) filter.kind = kind;
    const search = optText(o, 'text', { max: 200, allowEmpty: true })?.trim();
    if (search) filter.text = search;
    const limit = optNum(o, 'limit', { min: 1, max: 500 });
    if (limit !== undefined) filter.limit = limit;
    return ctx.extras.media.list(filter);
  });

  table.add('media.describe', { agent: 'open', params: {
    type: 'object',
    description: 'Sets the description/tags of a stored file (by the human). Owner scope.',
    properties: {
      fileId: { type: ['string', 'null'], minLength: 64, maxLength: 64 },
      description: { type: ['string', 'null'], maxLength: 4000 },
      tags: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 30 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const patch: MediaPatch = {};
    const description = optText(o, 'description', { max: 4000, allowEmpty: true, multiline: true });
    if (description !== undefined) patch.description = description;
    const tags = optStrings(o, 'tags', { maxItems: 30, max: 60 });
    if (tags) patch.tags = tags;
    return ctx.extras.media.describe(fileId(o), patch, HUMAN_ID);
  });

  // R41: a small thumbnail for the Media list's row – an image's, a video's poster frame; made once by the PC's media analyzer.
  table.add('media.thumb', { agent: 'open', params: {
    type: 'object',
    description: 'a small thumbnail (≤ 160 px) of a stored image or a video\'s poster frame, made once and kept; null when it has none.',
    properties: { fileId: { type: ['string', 'null'], minLength: 64, maxLength: 64 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const id = fileId(o);
    return ctx.extras.media.thumb ? ctx.extras.media.thumb(id) : null;
  });

  // MM6: what still uses a file, and deleting it for good (with the confirmed messages that
  // show it). Owner only – like deleting a chat, removing stored files stays on the PC.
  table.add('media.uses', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'what still uses a stored file (messages, drafts, tasks, avatars …; busy = an agent works with it). Owner scope.',
    properties: { fileId: { type: ['string', 'null'], minLength: 64, maxLength: 64 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return ctx.extras.media.uses(fileId(o));
  });

  table.add('media.delete', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'deletes a stored file for good with the listed messages that show it; \'conflict\' (details.uses) while anything else uses it. Owner scope.',
    properties: {
      fileId: { type: ['string', 'null'], minLength: 64, maxLength: 64 },
      messageIds: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 100 },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const id = fileId(o);
    await ctx.extras.media.delete(id, { messageIds: optIds(o, 'messageIds', 100) ?? [] });
    return { ok: true as const };
  });
}
