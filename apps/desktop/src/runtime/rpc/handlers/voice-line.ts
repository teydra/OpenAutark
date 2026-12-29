// RPC voice.line (task 3.1.71): Moonwalk's panel on this PC hears words while they are spoken (voice/live-hearing.ts). Only this PC's
// own window: the phone holds the login itself and opens its own line. Registered from handlers/index.ts.
// Owns: who may ask and the param check. Never: the socket or the login.

import '../../../shared/api/methods-voice-line.ts'; // the method shape (module augmentation)
import { WorkforceError } from '../../../shared/errors.ts';
import { systemEnvironment } from '../../settings/defaults.ts';
import { serviceLanguage } from '../../voice/local/service.ts';
import { liveHearing } from '../../voice/live-hearing.ts';
import { input, optText, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';

const SOUND = 1_500_000; // 23 s: more never waits in a page

export function register(table: HandlerTable): void {
  table.add('voice.line', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'One step of this PC\'s live hearing (Moonwalk\'s panel): sound out, the words so far back.',
    properties: {
      line: { type: ['string', 'null'], maxLength: 64 },
      sound: { type: ['string', 'null'], maxLength: SOUND },
      end: { type: ['boolean', 'null'] },
      close: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    if (ctx.scope.kind === 'device') throw new WorkforceError('forbidden', 'Only Autark on this PC listens here.');
    const o = input(params);
    let locale: string | undefined;
    try { locale = systemEnvironment().locale; } catch { locale = undefined; }
    const language = serviceLanguage(locale, locale); // the plan's own hint; without one fast German begins with an English word
    return liveHearing(ctx.services, { line: text(o, 'line', { max: 64 }), sound: optText(o, 'sound', { max: SOUND }), end: o.end === true, close: o.close === true, ...(language && language !== 'en' ? { language } : {}) });
  });
}
