// Owns: one synchronized creation in local-company.test.ts. Never: a company outside the temporary PC.
import { parentPort, workerData } from 'node:worker_threads';
import { reserveLocalCompany } from '../../../src/runtime/root/profiles.ts';

const { app, gate, input } = workerData;
parentPort.postMessage('ready');
for (let n = Atomics.load(gate, 0); n < 2; n = Atomics.load(gate, 0)) Atomics.wait(gate, 0, n);
reserveLocalCompany(app, input.profileId, { company: input.company });
