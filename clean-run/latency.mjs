// A thread of its own that asks the runtime one small question again and again and notes how long each answer took,
// so the driver's own database reads do not colour the numbers.
import { parentPort, workerData } from 'node:worker_threads';

const { connect } = await import(workerData.lib);
const client = await connect(workerData.port, workerData.token);
client.events.push = () => 0; // nothing subscribed, nothing kept
let on = true;
parentPort.on('message', () => { on = false; });
const times = [];
let failed = 0;
while (on) {
  const from = performance.now();
  try {
    await client.call('system.info');
    times.push(performance.now() - from);
  } catch {
    failed += 1;
    break;
  }
  await new Promise((resolve) => { setTimeout(resolve, 50); });
}
client.close();
parentPort.postMessage({ times, failed });
parentPort.close();
