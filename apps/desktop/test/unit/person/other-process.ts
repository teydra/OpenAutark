// Another process of Autark on the same test PC (record.test.ts): `hold <dir>` speaks for the device until it is killed;
// `die <dir>` is killed in the middle of the write that begins a My ID.

import { writeSync } from 'node:fs';
import { Pc } from './pcs.ts';

const [what, dir] = process.argv.slice(2);
const pc = new Pc(dir, 'machine a');
if (what === 'hold') {
  await pc.speak();
  writeSync(1, 'speaks');
  setInterval(() => undefined, 1000);
} else {
  pc.now = () => { writeSync(1, 'writes'); process.kill(process.pid, 'SIGKILL'); return 0; }; // asked for the day of the first entry, with the key already written
  await pc.speak();
  await pc.speaker.begin();
}
