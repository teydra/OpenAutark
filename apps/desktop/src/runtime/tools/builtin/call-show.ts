// call.show (owner 22.12.2026: "in every call the agent is there with a picture it fills itself"): my picture in an Autark
// call or meeting. It is my look until I show something: a whole screen, one app's window, an area of the screen, or an
// image or a video. One source at a time; called without one I am back at my look. Everyone in the call gets it as my own
// video, guests on the meeting link too, so showing passes the switch for messages to other people, and a capture also the
// one for this PC's apps. A person ends it with one tap, and it ends with the call.
// Registered in tools/builtin/index.ts; found through tools.find.
// Owns: the arguments, the file they name and the refusals. Never: the picture's life (calls/pictures.ts), the capture
// (main/picture-window.ts), or a meeting of another service.

import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import { isOutsideLeg } from '../../../shared/model/call.ts';
import type { PictureSource, ScreenChoice } from '../../../shared/model/call-picture.ts';
import { sniffMime } from '../../../shared/files/mime.ts';
import { callRecordOf } from '../../calls/call-row.ts';
import { agentSeen } from '../../calls/live/call-people.ts';
import { mayJoin } from '../../calls/live/calls-chat.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { picturesOf } from '../../calls/pictures.ts';
import { storedId } from '../../media/outputs.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../types.ts';
import { failure, json } from '../types.ts';
import { myCall } from './call-invite.ts';
import { missText } from './file-miss.ts';
import { readPath } from './files.ts';
import { readableMedia } from './media-common.ts';
import { clip, defineTool, internal } from './util.ts';

interface Args extends ScreenChoice { file?: string; loop?: boolean; call?: string }

const SOURCES = ['screen', 'window', 'area', 'file'] as const;
const named = (args: Args) => SOURCES.filter((one) => args[one] !== undefined);

/** The stored file `given` names by its id or its "stored at" path; undefined: a path on this PC. */
const idOf = (ctx: ToolContext, given: string) => storedId(ctx.services.paths, given) ?? (/^[a-f0-9]{64}$/i.test(given.trim()) ? given.trim() : undefined);

/** What I show, as the person's ask names it. */
function shown(args: Args, ctx: ToolContext): string {
  if (args.file !== undefined) {
    const id = idOf(ctx, args.file);
    const found = id ? readableMedia(ctx, id, 'show') : undefined;
    return `the file “${found ? 'info' in found && found.info.name || 'a stored file' : path.win32.basename(args.file)}”`;
  }
  return args.window !== undefined ? `the window “${args.window}”` : args.area ? 'a part of the screen' : 'a whole screen';
}

/** The first bytes say what a file is: its name may lie or say nothing. */
async function typeOf(file: string): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(64);
    return sniffMime(head.subarray(0, (await handle.read(head, 0, head.length, 0)).bytesRead));
  } finally { await handle.close(); }
}

/** The image or video `given` names. */
async function fileSource(ctx: ToolContext, given: string, loop: boolean): Promise<{ source: PictureSource } | { refused: ToolOutput }> {
  const id = idOf(ctx, given);
  let file: string;
  let name = path.basename(given);
  if (id) {
    const found = readableMedia(ctx, id, 'show');
    if ('refused' in found) return found;
    file = await ctx.services.files.local(found.info.fileId);
    name = found.info.name || 'a stored file';
  } else file = await readPath(ctx, given);
  if (!(await stat(file).catch(() => undefined))?.isFile()) return { refused: failure(id ? 'The bytes of this stored file are not on this PC and could not be fetched.' : await missText(ctx, given, file)) };
  const mime = await typeOf(file);
  if (!/^(image|video)\//.test(mime)) return { refused: failure(`${name} is no image or video I can show. A document I open in an app and show its window.`) };
  return { source: { file, mime, name, ...(loop ? { loop } : {}) } };
}

const show = defineTool<Args>({
  name: 'call.show',
  description: 'Fills my picture in a call or meeting: what everyone there sees of me, guests on the meeting link too. I show a whole screen, one app\'s window, an area of the screen, or an image or a video. One at a time: the next takes its place, and called with none of them I am back at my look. A video ends by itself; its sound plays to everyone in the call, also into a meeting outside Autark that the call has joined, where the picture does not go.',
  inputSchema: {
    type: 'object',
    properties: {
      screen: { type: 'integer', minimum: 0, maximum: 15, description: 'A whole screen, counted from 0 as computer.screenshot counts them.' },
      window: { type: 'string', minLength: 1, maxLength: 200, description: "One app's window, by words of its title; it may lie behind others, but not be minimized." },
      area: {
        type: 'object', description: 'One part of a screen, in screen pixels.',
        properties: { x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number', minimum: 16 }, height: { type: 'number', minimum: 16 } },
        required: ['x', 'y', 'width', 'height'], additionalProperties: false,
      },
      file: { type: 'string', minLength: 1, maxLength: 1000, description: 'An image or a video: its path on this PC, or the id of a stored file.' },
      loop: { type: 'boolean', description: 'file: the video starts again at its end.' },
      call: { type: 'string', maxLength: 128, description: 'Default the call in this chat, else the one I am part of.' },
    },
    additionalProperties: false,
  },
  category: 'communicate',
  needs: {
    effect: [...SOURCES],
    files: ['file'],
    // Everyone in the call sees it, so both asks are for this one call; and no list of apps lets a capture through.
    more: (args, { resource }) => {
      const sources = named(args as Args);
      const about = resource ?? '';
      if (!sources.length) return [];
      return [{ capability: 'message', about }, ...(sources.some((one) => one !== 'file') ? [{ capability: 'computer' as const, about, capture: true as const }] : [])];
    },
  },
  describe: (args, ctx) => {
    if (!named(args).length) return internal('Back to my look in the call');
    const hub = callHub(ctx.services);
    const call = hub && myCall(hub, ctx, args.call);
    const text = shown(args, ctx);
    const does = `Show ${clip(text, 90)} in the call`;
    // the call's seat in an outside meeting hears the call, so a video's sound too
    const outside = args.file && call ? callRecordOf(ctx.services, call.conversationId, call.callId)?.joined?.find(isOutsideLeg)?.name : undefined;
    return { ...internal(does, call?.callId), external: true, ask: { verb: 'show', text, detail: `${does}${args.file ? `: ${args.file}` : ''}${outside ? `\nThe sound of a video is also heard in the ${outside} meeting.` : ''}` } };
  },
  async run(args, ctx) {
    const sources = named(args);
    if (sources.length > 1) return failure('Name one of screen, window, area or file (an area finds its screen itself).');
    const hub = callHub(ctx.services);
    const call = hub && myCall(hub, ctx, args.call);
    if (!call) return failure(args.call ? 'No call runs in that chat.' : 'No call runs that I am part of.');
    const pictures = picturesOf(ctx.services);
    if (!pictures) return failure('This Autark runs without a screen, so it has no window that could send a picture.');
    const me = ctx.agent.id;
    if (!sources.length) return json({ ok: true, shown: 'my look', ...(pictures.look(call.callId, me) ? {} : { note: 'I showed nothing else.' }) });
    const role = call.agents.find((agent) => agent.agentId === me)?.role;
    if (!agentSeen(ctx.services, call.conversationId, role)) return failure(role === 'listening' ? 'I only listen to this call in the background, so nobody sees me in it. With call.invite, naming nobody, I ask to come in.' : 'I am not in this call.');
    const closed = mayJoin(ctx.services, call, me, `agent:${me}`, 'listening');
    if (closed) return failure(`I may not show anything in this call: ${closed}.`);
    let source: PictureSource;
    if (args.file !== undefined) {
      const found = await fileSource(ctx, args.file, args.loop === true);
      if ('refused' in found) return found.refused;
      source = found.source;
    } else source = { choice: args.screen !== undefined ? { screen: args.screen } : args.window !== undefined ? { window: args.window } : { area: args.area } };
    ctx.status('showing it in the call');
    const { linked, devices, ...state } = await pictures.show({ callId: call.callId, conversationId: call.conversationId }, { id: me, name: ctx.agent.name }, source);
    return json({
      ok: true, ...state, seenBy: linked,
      ...(linked.length ? {} : { note: devices ? 'No device in the call is connected to it yet; it goes to each one as soon as it is.' : 'Nobody is in the call with a device that shows pictures; whoever joins sees it.' }),
    });
  },
});

export const callShowTools: ToolDef[] = [show];
