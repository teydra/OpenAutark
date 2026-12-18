// One company's start beside others (profile-ownership.test.ts): waits at the gate, starts, then renames itself at once.
// No hard links here, as on some drives. Owns: that one start. Never: a company outside the test's temp folder.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

fs.linkSync = () => { throw Object.assign(new Error('no hard links'), { code: 'ENOSYS' }); };
syncBuiltinESMExports();
const { profileLogins } = await import('../../../src/runtime/root/profiles.ts');
const { app, gate, name } = workerData;
parentPort.postMessage('ready');
Atomics.wait(gate, 0, 0);
profileLogins(app);
fs.writeFileSync(path.join(app.dataDir, 'settings.json'), JSON.stringify({ profile: { name } }));
