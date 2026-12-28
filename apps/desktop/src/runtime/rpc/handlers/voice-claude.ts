// RPC voice.claude* (28.12.2026): Claude Code on this PC hears a dictation spoken at it (runtime/voice/claude/hearing.ts).
// Who may call: the person in the app's own window on this PC. It opens this PC's microphone and rests on their own yes, so no agent,
// no linked device and no page of the data folder starts it or gives that yes.
// Owns: who may call, the param check, the end of a take whose page went away. Never: the yes itself, the program, or logging a word.

import '../../../shared/api/methods-voice-claude.ts'; // the method shapes (module augmentation)
import { WorkforceError } from '../../../shared/errors.ts';
import type { ClaudeHearing } from '../../voice/claude/hearing.ts';
import { input, optLanguage, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const TAKE_MAX = 64;
const TAKE = { type: ['string', 'null'], maxLength: TAKE_MAX };

function hearing(ctx: Pick<HandlerContext, 'scope' | 'extras'>): ClaudeHearing {
  if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Claude listens only to a dictation spoken in the app on this PC.');
  const claude = ctx.extras.voice.claude;
  if (!claude) throw new WorkforceError('unavailable', 'Claude cannot listen here.');
  return claude;
}

/** The take each connection started last. */
const started = new WeakMap<AbortSignal, { claude: ClaudeHearing; take: string }>();

/** A page that crashed or was loaded again cannot stop its take any more: the microphone closes with its connection. */
function endsWithItsPage(signal: AbortSignal, claude: ClaudeHearing, take: string): void {
  signal.throwIfAborted();
  if (!started.has(signal)) {
    signal.addEventListener('abort', () => { const last = started.get(signal); last?.claude.cancel(last.take); }, { once: true });
  }
  started.set(signal, { claude, take });
}

export function register(table: HandlerTable): void {
  table.add('voice.claudeAccept', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'The person\'s own yes: Claude Code hears what is dictated at this PC.',
    properties: {},
    additionalProperties: false,
  } }, (_params, ctx) => {
    hearing(ctx).accept();
    return { ok: true };
  });
  table.add('voice.claudeStart', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Claude Code listens to this PC\'s microphone for this take.',
    properties: { take: TAKE, language: { type: ['string', 'null'], maxLength: 16 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const claude = hearing(ctx);
    const take = text(o, 'take', { max: TAKE_MAX });
    const language = optLanguage(o, 'language');
    endsWithItsPage(ctx.signal, claude, take);
    await claude.start(take, language);
    return { ok: true };
  });
  table.add('voice.claudeStop', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'The take\'s end; answers its words.',
    properties: { take: TAKE },
    additionalProperties: false,
  } }, async (params, ctx) => ({ text: await hearing(ctx).stop(text(input(params), 'take', { max: TAKE_MAX })) }));
  table.add('voice.claudeCancel', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Throws the take away.',
    properties: { take: TAKE },
    additionalProperties: false,
  } }, (params, ctx) => {
    hearing(ctx).cancel(text(input(params), 'take', { max: TAKE_MAX }));
    return { ok: true };
  });
}
