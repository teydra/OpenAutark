// An adb of its own for the tests of the link's repair (adb-repair.ts): a real server on a free port – never 5037, where the PC's own
// phones hang – that can hang (it takes connections and says nothing), answer slowly, or answer while one of its phones is stuck; and
// the client's commands, which run into their time limit there as the real ones do.
// Owns: these fakes only.

import type { TestContext } from 'node:test';
import { connect as dial, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { AdbPhone, type AdbDeps } from '../../../src/runtime/phone/adb.ts';
import type { ExecOptions, ExecResult } from '../../../src/runtime/phone/adb-exec.ts';
import { askServer, type AdbServer, type ServerHolder } from '../../../src/runtime/phone/adb-server.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { MemoryLogger } from '../fakes.ts';
import { sentTo } from './fakes.ts';

/** A command the test did not let through ends after this, whatever limit it carries. */
const LIMIT = 700;
/** The waits of adb-repair.ts, short. `rest` stays long: a second repair would show. */
export const WAITS = { firstLook: 40, nextLook: 60, answer: 200, lastAsk: 100, gone: 1_000, look: 10, rest: 60_000, phones: 3_000 };
export const CABLE = 'R58N000TEST';
export const WIFI = '192.0.2.20:37099';
export const AWAKE = 'mWakefulness=Awake\n  KeyguardServiceDelegate\n   showing=false\nAutarkWindowFocus:\nmCurrentFocus=Window{abc u0 com.example/.Main}';

/** Timers that keep the test alive, unlike the runtime's. */
const timers = { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>) };

export async function adbBench(t: TestContext, deps: Partial<AdbDeps> = {}) {
  const open = new Set<Socket>();
  const doors = new Map<string, Socket>();
  let server: Server | undefined;
  let port = 0;
  const bench = {
    /** The server takes connections and says nothing. */
    hangs: false,
    /** The fresh one does too. */
    freshHangs: false,
    /** How long the server takes for its version. */
    slowMs: 0,
    /** How long a phone takes for a command. */
    phoneMs: 0,
    phones: [CABLE, WIFI] as string[],
    /** Phones that answer nothing until their connection is renewed; `dead`: not then either. */
    stuck: new Set<string>(),
    dead: false,
    holder: { pid: 4242, name: 'adb.exe' } as ServerHolder | undefined,
    /** Called when the port's holder is looked up. */
    looked: () => {},
    /** Called when the server is about to be ended: the repair is under way. */
    ending: () => {},
    /** Called with each command before it goes; may let the server hang. */
    on: (_command: string) => {},
    ended: [] as number[],
    starts: 0,
    sent: [] as string[],
    /** The commands that hold these words. */
    count: (words: string) => bench.sent.filter((command) => command.includes(words)).length,
    phone: undefined as unknown as AdbPhone,
    server: undefined as unknown as AdbServer,
    log: new MemoryLogger(),
  };

  const start = async (): Promise<void> => {
    const made = server = createServer((socket) => {
      open.add(socket);
      socket.on('close', () => open.delete(socket));
      socket.on('error', () => undefined);
      socket.on('data', () => { if (!bench.hangs) setTimeout(() => socket.writable && socket.end('OKAY00040029'), bench.slowMs); });
    });
    await new Promise<void>((resolve, reject) => { made.once('error', reject); made.listen(port, '127.0.0.1', () => resolve()); });
    port = (made.address() as AddressInfo).port;
  };
  const stop = async (): Promise<void> => {
    const gone = server;
    server = undefined;
    for (const socket of [...open, ...doors.values()]) socket.destroy();
    doors.clear();
    if (gone) await new Promise<void>((resolve) => { gone.close(() => resolve()); });
  };
  await start();
  t.after(async () => { bench.phone.stop(); await stop(); });

  const answer = async (args: string[]): Promise<Partial<ExecResult> & { text?: string }> => {
    const said = args.join(' ');
    if (args[0] === 'devices') return { text: `List of devices attached\n${[...bench.phones, ...doors.keys()].map((serial, at) => `${serial} device product:test model:Test device:test transport_id:${at + 1}`).join('\n')}\n` };
    if (args[0] === 'connect') {
      if (args[1]!.startsWith('127.0.0.1:')) {
        const socket = dial(Number(args[1]!.split(':')[1]), '127.0.0.1');
        await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject); });
        socket.on('error', () => undefined);
        doors.set(args[1]!, socket);
      } else if (!bench.phones.includes(args[1]!)) bench.phones.push(args[1]!);
      if (!bench.dead) bench.stuck.delete(args[1]!);
      return { text: `connected to ${args[1]}\n` };
    }
    if (args[0] === 'disconnect') { doors.get(args[1]!)?.destroy(); doors.delete(args[1]!); bench.phones = bench.phones.filter((serial) => serial !== args[1]); return { text: `disconnected ${args[1]}\n` }; }
    if (said.endsWith(' reconnect')) { if (!bench.dead) bench.stuck.delete(args[1]!); return { text: 'reconnecting\n' }; }
    if (args[0] === '-s' && !bench.phones.includes(args[1]!) && !doors.has(args[1]!)) return { code: 1, stderr: `adb: device '${args[1]}' not found` };
    if (bench.phoneMs && said.includes(' shell ')) await new Promise((resolve) => { setTimeout(resolve, bench.phoneMs); });
    if (said.includes('dumpsys')) return { text: AWAKE };
    if (said.includes('wm size')) return { text: 'Physical size: 1080x2400\n' };
    return { text: `ran ${said}` };
  };

  const exec = async (_command: string, line: string[], options: ExecOptions): Promise<ExecResult> => {
    const args = sentTo(line, options);
    const said = args.join(' ');
    bench.sent.push(said);
    bench.on(said);
    if (args[0] === 'start-server') { bench.starts++; bench.hangs = bench.freshHangs; await start(); return { code: 0, stdout: new Uint8Array(), stderr: '' }; }
    // As the real client: no answer, until its limit or until it is ended.
    if (!server || bench.hangs || (args[0] === '-s' && bench.stuck.has(args[1]!) && args[2] !== 'reconnect')) {
      return await new Promise<ExecResult>((_resolve, reject) => {
        const late = () => { clearTimeout(timer); reject(new WorkforceError('timeout', 'The phone did not answer in time.')); };
        const timer = setTimeout(late, Math.min(options.timeoutMs, LIMIT));
        options.signal?.addEventListener('abort', late, { once: true });
      });
    }
    const { text, ...result } = await answer(args);
    return { code: 0, stdout: Buffer.from(text ?? ''), stderr: '', ...result };
  };

  bench.server = {
    where: `port ${port}`,
    says: (timeoutMs) => askServer({ host: '127.0.0.1', port }, timeoutMs),
    holder: async () => { await new Promise((resolve) => { setImmediate(resolve); }); bench.looked(); return bench.holder; }, // as long as a real look: not at once
    end: async (holder) => { bench.ending(); bench.ended.push(holder.pid); await stop(); return true; },
  };
  const build = (more: Partial<AdbDeps> = {}) => new AdbPhone({
    log: bench.log, exec, finder: { find: async () => ({ command: 'adb', prefixArgs: [], path: 'adb' }) }, timers, server: bench.server, repairWaits: WAITS, ...deps, ...more,
  });
  bench.phone = build();
  return Object.assign(bench, { build });
}
