// One piece of work in a process of its own, which ends itself for good right before its n-th change on the disk, a file it
// was writing left half: what a power cut or an ended app leaves behind (stopped.ts runs it, each test looks at what the next
// start finds). No `finally` and no `catch` of the work runs after that, as with a thrown error they would.
// Owns: the count of the changes and the stop. Never: a folder outside the temporary PC it is handed.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const { work, app, input, on, stopAt } = JSON.parse(process.argv[2]);
const { usersApart } = await import('../../../src/runtime/root/local-users.ts');
usersApart.on = on;

const works = {
  /** The notes about people at a company's start (knowledge/service.ts startMemory). */
  notes: async () => {
    const { pcMemoryDir, syncPersonMemory } = await import('../../../src/runtime/knowledge/pc-memory.ts');
    return () => syncPersonMemory(input.root, pcMemoryDir(app));
  },
  create: async () => {
    const { reserveLocalCompany } = await import('../../../src/runtime/root/profiles.ts');
    return () => reserveLocalCompany(app, input.profileId, input.start);
  },
  join: async () => {
    const { reserveLocalCompany } = await import('../../../src/runtime/root/profiles.ts');
    return () => reserveLocalCompany(app, input.profileId, input.start);
  },
};
const run = await works[work]();

let changes = 0;
/** `half`: what the stopped change itself leaves behind. */
function counted(on, name, half) {
  const real = on[name];
  on[name] = function (...given) {
    changes += 1;
    if (changes === stopAt) {
      half?.(real, given);
      fs.writeSync(1, 'stopped');
      process.kill(process.pid, 'SIGKILL');
      for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); // nothing after it, however late the end comes
    }
    return real.apply(this, given);
  };
}
const firstHalf = (bytes) => bytes.subarray(0, bytes.length >> 1);
const { writeFileSync: write } = fs;
counted(fs, 'copyFileSync', (_real, [from, to]) => write(to, firstHalf(fs.readFileSync(from))));
counted(fs, 'writeFileSync', (_real, [file, data, options]) => write(file, firstHalf(Buffer.from(data)), options));
for (const name of ['mkdirSync', 'mkdtempSync', 'renameSync', 'rmSync', 'rmdirSync', 'unlinkSync', 'utimesSync']) counted(fs, name);
counted(DatabaseSync.prototype, 'exec'); // the record of this PC's users: before it opens, before its tables, before its commit
syncBuiltinESMExports();

run();
fs.writeSync(1, `done after ${changes}`);
