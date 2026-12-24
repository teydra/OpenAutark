// The tool phone.script (24.12.2026): my own JavaScript inside the Autark app on the person's Android phone (script.ts says how
// it travels and which phones have it). It is judged as running code, like shell.exec: it asks for phone use and for running a
// command, each time, with the whole code behind "Details" – never as a tap in one app, and with no yes for the rest of the job.
// Owns: the schema, its asks and its summary. Never: reads the code to decide whether it is harmless.

import { defineTool } from '../tools/builtin/util.ts';
import { failure, text, type ToolDef } from '../tools/types.ts';
import { PHONE_LINKED } from './linked.ts';
import { NO_APP_PHONE, SCRIPT_MAX_BYTES, SCRIPT_SECONDS, SCRIPT_SECONDS_MAX, scriptOnPc, scriptText, type ScriptPhone } from './script.ts';
import { phone, phoneStep } from './step.ts';

/** The first version that has the tool: an older PC that holds the phone gets no call. */
export const SCRIPT_SINCE = '0.3.76-beta.8';

const bytes = (code: string) => Buffer.byteLength(code, 'utf8');

export function scriptTool(driver: ScriptPhone): ToolDef {
  const tool = defineTool<{ serial?: string; code: string; seconds?: number }>({
    name: 'phone.script',
    description: "Runs my own JavaScript inside the Autark app on the person's Android phone and gives back what it returns. It is for what no other tool does there: a fresh GPS position, a sensor, Bluetooth, or finding, sorting, renaming and deleting photos and files – copying them to a PC or back stays with phone.files and phone.push_media. The code is the body of a function, without async/await; it has context, java, android and Packages, and autark.log, autark.ask(permission), autark.until, autark.sleep, autark.location, autark.trash and autark.restore. Android may ask the person for a permission first. The person switches this on in the Autark app; an iPhone and the edition from Google Play do not have it. A PC's own files and programs are shell.exec's job. Ready examples: knowledge.open devices/phone-script.",
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', minLength: 1, maxLength: SCRIPT_MAX_BYTES, description: 'The body of a function, up to 64 KB: `return` gives the result, as JSON.' },
        seconds: { type: 'integer', minimum: 1, maximum: SCRIPT_SECONDS_MAX, description: `How long it may run, default ${SCRIPT_SECONDS}. The person's time at a permission question does not count.` },
      },
      required: ['code'], additionalProperties: false,
    },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone', effect: ['code', 'serial'], more: () => [{ capability: 'commands' }] },
    waitsOn: 'phone',
    onPc: scriptOnPc,
    wire: (args) => ({ name: 'phone.script', args: { ...args }, since: SCRIPT_SINCE }),
    // Before anyone is asked: what can never run.
    refusedNow: (_ctx, args) => driver.noScript?.(args.serial)
      ?? (bytes(args.code) > SCRIPT_MAX_BYTES ? `This code has ${Math.ceil(bytes(args.code) / 1024)} KB and a phone takes 64 KB at most. Nothing ran.` : undefined),
    // The code can change or delete anything the app may; nobody can take that back here.
    describe: (args, ctx) => ({ ...phone(`Run code in the Autark app on the phone (${args.code.length} characters, up to ${args.seconds ?? SCRIPT_SECONDS} s)`, ctx, false), ask: { verb: 'script', detail: args.code } }),
    async run(args, ctx) {
      if (!driver.script) return failure(NO_APP_PHONE);
      ctx.status('running code on the phone');
      const answer = await driver.script(args.serial, { code: args.code, seconds: args.seconds ?? SCRIPT_SECONDS }, phoneStep(ctx));
      return answer.ok ? text(scriptText(answer)) : failure(scriptText(answer));
    },
  });
  return { ...tool, worksWhen: PHONE_LINKED };
}
