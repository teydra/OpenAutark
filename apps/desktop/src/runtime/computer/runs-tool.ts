// computer.runs: whether a program still runs on a PC, by its name or process number. What `waitFor.process` looks at
// (waits/short.ts), and a source for any other wait on a program.
// Owns: the tool and how a name is matched. Never: ends or starts a program, or lists the others.

import { readPrograms } from '../system/memory-reading.ts';
import { defineTool, internal } from '../tools/builtin/util.ts';
import { text, type ToolDef } from '../tools/types.ts';

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };
const bare = (name: string): string => name.trim().toLowerCase().replace(/\.exe$/, '');

export function runsTool(programs: typeof readPrograms = readPrograms, platform: NodeJS.Platform = process.platform): ToolDef {
  return defineTool<{ program: string }>({
    name: 'computer.runs', hidden: 'computer.memory',
    description: 'Tells whether a program still runs, by its name or process number.',
    inputSchema: {
      type: 'object',
      properties: { program: { type: 'string', minLength: 1, maxLength: 200, description: 'e.g. notepad or 4312.' } },
      required: ['program'], additionalProperties: false,
    },
    category: 'read', remote: true,
    needs: {},
    describe: (args) => internal(`Look whether ${args.program} runs`),
    async run({ program }) {
      if (/^[1-9]\d*$/.test(program.trim())) {
        const pid = Number(program);
        return text(alive(pid) ? `running – process ${pid}` : `not running – process ${pid} has ended`);
      }
      const name = platform === 'linux' ? bare(program).slice(0, 15) : bare(program); // Linux keeps 15 characters of a name
      const found = (await programs(platform)).some((one) => bare(one.name) === name);
      return text(found ? `running – ${program.trim()}` : `not running – no process "${program.trim()}" runs`);
    },
  });
}
