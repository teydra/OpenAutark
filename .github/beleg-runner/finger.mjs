// Loopback only: emulate the user's finger at the emulator hardware console.
// Uses the SDK-created ephemeral local console token; never prints console input or replies.
import { createConnection } from 'node:net';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

export async function makeHumanFinger() {
  const consoleSocket = createConnection({ host: '127.0.0.1', port: 5554 });
  let buffer = '', waiter;
  consoleSocket.setEncoding('utf8');
  consoleSocket.on('data', chunk => {
    buffer += chunk;
    waiter?.();
  });
  const result = () => new Promise((ok, no) => {
    const timer = setTimeout(() => { waiter = undefined; no(new Error('emulator console timed out')); }, 4000);
    waiter = () => {
      const match = /(?:^|\n)(OK|KO(?::[^\r\n]*)?)\r?\n/.exec(buffer);
      if (!match) return;
      clearTimeout(timer);
      waiter = undefined;
      buffer = buffer.slice(match.index + match[0].length);
      if (match[1] === 'OK') ok();
      else no(new Error('emulator console rejected fixture command'));
    };
    waiter();
  });
  const command = async (input) => {
    consoleSocket.write(input + '\n');
    return result();
  };
  try {
    await once(consoleSocket, 'connect');
    await result();
    const token = readFileSync(join(homedir(), '.emulator_console_auth_token'), 'utf8').trim();
    if (!/^[\w+/=-]+$/.test(token)) throw new Error('test console token invalid');
    await command('auth ' + token);
  } catch (e) {
    consoleSocket.destroy();
    throw e;
  }
  return {
    async down({x,y}) {
      await command(`event send EV_ABS:ABS_MT_TRACKING_ID:1 EV_ABS:ABS_MT_POSITION_X:${x} EV_ABS:ABS_MT_POSITION_Y:${y} EV_KEY:BTN_TOUCH:1 EV_SYN:0:0`);
    },
    async up() {
      await command('event send EV_ABS:ABS_MT_TRACKING_ID:-1 EV_KEY:BTN_TOUCH:0 EV_SYN:0:0');
    },
    async text(value) {
      if (!/^[A-Za-z0-9 ]+$/.test(value)) throw new Error('fixture text must be plain ASCII');
      await command('event text ' + value);
    },
    close() { consoleSocket.destroy(); },
  };
}

export async function virtualClick(finger, point) {
  await finger.down(point);
  await sleep(100);
  await finger.up();
}
