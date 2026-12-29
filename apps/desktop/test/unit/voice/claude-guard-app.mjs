// The app of claude-guard.test.ts: it dictates through the stand-in in the real hidden terminal of this system until it is killed.
// Owns: that one take. Never: ends it.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { ClaudeEar } from '../../../src/runtime/voice/claude/ear.ts';

const standIn = fileURLToPath(new URL('./claude-ear-stand-in.mjs', import.meta.url));
const root = process.argv[2];
const ear = new ClaudeEar({
  supervisor: new Supervisor({}),
  executables: { find: async () => ({ command: process.execPath, prefixArgs: [standIn], path: standIn }) },
  tempDir: root,
  times: { start: 60_000, open: 60_000 },
});
await ear.start({ take: 'a', home: path.join(root, 'home') });
process.stdout.write('listening');
setInterval(() => undefined, 1000);
