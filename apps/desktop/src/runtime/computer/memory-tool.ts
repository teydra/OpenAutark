// computer.memory (19.12.2026): an agent sees how much memory and disk a PC has left and which other programs hold the most, and
// asks one that nobody uses to close – so that its work goes on instead of waiting on memory. The same rule as the regular
// cleaning (system/unused-programs.ts), but here the agent judges, not a small model.
// Owns: the tool's words and checks. Never: closes a program in use or one the rule cannot judge, ends a process, or closes
// anything while another agent works at this PC or the person switched "Close programs nobody uses" off.

import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { gbOf, noteClosing } from '../system/pc-cleanup.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { text, type ToolDef } from '../tools/types.ts';
import { callerOf } from './lease.ts';
import { otherPrograms, roomOf } from './programs.ts';
import { deviceAction } from './seen.ts';
import type { ComputerService } from './service.ts';

/** Programs listed at most. */
const LISTED = 12;
const bare = (name: string): string => name.trim().replace(/\.exe$/i, '').toLowerCase();

export function memoryTool(computer: ComputerService): ToolDef {
  return defineTool<{ program?: string }>({
    name: 'computer.memory',
    description: 'Shows the free memory and disk of a PC and its biggest other programs, each with whether it stands unused or why it stays open. With program I ask that one to close, as its own X does, when nobody uses it; a program in use is refused, none is ended by force.',
    inputSchema: {
      type: 'object',
      properties: { program: { type: 'string', minLength: 1, maxLength: 120, description: 'The name from the list, e.g. chrome. Without it nothing closes.' } },
      additionalProperties: false,
    },
    category: 'device', remote: true,
    needs: { gate: 'computer', app: true },
    describe: (args, ctx) => (args.program
      ? deviceAction(`close ${args.program}, which nobody uses, to free memory`, ctx, false, bare(args.program))
      : deviceAction('read the free memory and the biggest programs', ctx)),
    async run(args, ctx) {
      const s = ctx.services;
      ctx.status(args.program ? `closing ${args.program}` : 'reading the memory');
      const room = await roomOf(s, computer);
      const programs = await otherPrograms(s, computer, ctx.signal);
      const free = `Free: ${gbOf(room.ram.free)} of ${gbOf(room.ram.total)} RAM${room.commit === undefined ? '' : `, ${gbOf(room.commit)} Windows can still give to programs`}${room.disk === undefined ? '' : `, ${gbOf(room.disk.free)} on ${room.disk.name === 'disk' ? 'the disk' : room.disk.name}`}.`;
      if (!programs) throw new WorkforceError('unavailable', `${free} The programs could not be read just now (another reading may be running). I try again in a minute.`);
      const redact = (value: string) => s.secrets.redact(value);
      if (!args.program) {
        const lines = programs.slice(0, LISTED).map((one) => `- ${one.name}: ${gbOf(one.bytes)} – ${one.keep ? `stays open: ${one.keep}` : 'stands unused'}${one.windows.length ? ` (${redact(one.windows.slice(0, 3).map((window) => `"${window.title.slice(0, 80)}"`).join(', '))})` : ''}`);
        return text([free, lines.length ? 'The biggest other programs:' : 'No other program holds much memory.', ...lines].join('\n'));
      }
      const named = programs.filter((one) => bare(one.name) === bare(args.program!));
      const program = named.find((one) => !one.keep) ?? named[0];
      if (!program) throw new WorkforceError('bad_request', `No heavy program "${args.program}" runs here. ${programs.length ? `I name one of: ${programs.slice(0, LISTED).map((one) => one.name).join(', ')}.` : 'No other program holds much memory.'}`);
      if (program.keep) throw new WorkforceError('conflict', `${program.name} stays open: ${program.keep}. Nothing was closed.`);
      if (s.settings.get().preferences.closeUnused === false) throw new WorkforceError('conflict', `The person switched "Close programs nobody uses" off (Settings › General), so ${program.name} stays open. I can ask them.`);
      const holder = computer.lease.current()?.caller;
      if (holder && holder.id !== callerOf(ctx).id) throw new WorkforceError('conflict', `${holder.name} is working at this PC, so ${program.name} stays open for now.`);
      const result = await computer.programs().close(program, ctx.signal);
      if (result && result !== 'used') noteClosing(path.join(s.paths.logs, 'pc-cleanup.md'), { at: s.clock.now(), by: ctx.agent.name, program, result }, redact);
      if (result === 'closed') return text(`${program.name} is closed; it held ${gbOf(program.bytes)}. Free now: ${gbOf((await roomOf(s, computer)).ram.free)} RAM.`);
      if (result === 'hidden') return text(`${program.name} closed its window but runs on in the background, so its ${gbOf(program.bytes)} are not free. I leave it at that: nothing is ended by force.`);
      if (result === 'open') return text(`${program.name} was asked to close and is still open: it may ask about unsaved work. I leave it to the person and do not ask it again.`);
      throw new WorkforceError('conflict', result === 'used' ? `${program.name} came into use meanwhile. Nothing was closed.` : `Windows gave no answer about ${program.name}. Whether it closed, the list shows (computer.memory).`);
    },
  });
}
