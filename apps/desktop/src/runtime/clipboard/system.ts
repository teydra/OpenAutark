// The PC's own clipboard, through a small script per system (resources/clipboard/): it says each new copy, one line each, and
// puts in what we give it. A line is the text as base64, or "*" and a PNG or JPEG as base64, already small enough to be sent;
// "-": something else was copied; "x": the person does not let us read.
// Owns: starting and ending those scripts. Never: decides what leaves this PC.

import path from 'node:path';
import { spawn, type ChildProcess } from '../../host/child-process.ts';

/** data: the text, or with `picture` the image file as base64. */
export interface Watch { write(data: string, picture?: boolean): void; stop(): void }
/** gone: the script ended; `listened`: it had come as far as looking at the clipboard. */
export interface ClipEvents { copied(data: string | null, picture?: boolean): void; refused(): void; gone(listened: boolean): void }
/** deaf: only take what arrives, read nothing. */
export type ClipSystem = (events: ClipEvents, deaf: boolean) => Watch;

const encode = (data: string, picture?: boolean) => (picture ? `*${data}` : Buffer.from(data, 'utf8').toString('base64'));

function run(command: string, args: string[], events: ClipEvents): ChildProcess {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] });
  let rest = '';
  let listened = false;
  child.stdout?.on('data', (chunk: Buffer) => {
    const lines = (rest + chunk.toString('ascii')).split('\n');
    rest = lines.pop()!;
    for (const line of lines.map((one) => one.trim())) {
      if (line === '-') events.copied(null);
      else if (line === 'x') events.refused();
      else if (line === '.') listened = true;
      else if (line.startsWith('*')) events.copied(line.slice(1), true);
      else if (line) events.copied(Buffer.from(line, 'base64').toString('utf8'));
    }
  });
  child.on('error', () => events.gone(listened));
  child.on('exit', () => events.gone(listened));
  child.stdin?.on('error', () => undefined);
  return child;
}

/** undefined: this system has no shared clipboard yet (Linux). */
export function systemClipboard(platform: NodeJS.Platform, resources: string): ClipSystem | undefined {
  // Another program runs these, so they stand beside the archive in a packaged app.
  const dir = path.join(resources, 'clipboard').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  if (platform === 'win32') {
    return (events) => {
      const child = run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'windows.ps1')], events);
      return { write: (data, picture) => { child.stdin?.write(`${encode(data, picture)}\n`); }, stop: () => { child.stdin?.end(); child.kill(); } };
    };
  }
  if (platform === 'darwin') {
    const script = ['-l', 'JavaScript', path.join(dir, 'mac.js')];
    return (events, deaf) => {
      // The Mac says nothing about a new copy, so this one looks once a second; writing is a short run of its own.
      let watcher = deaf ? undefined : run('/usr/bin/osascript', script, { ...events, refused: () => { events.refused(); watcher?.kill(); watcher = undefined; }, gone: (listened) => { if (watcher) events.gone(listened); } });
      return {
        write: (data, picture) => {
          const child = spawn('/usr/bin/osascript', [...script, 'write'], { stdio: ['pipe', 'ignore', 'ignore'] });
          child.on('error', () => undefined);
          child.stdin?.on('error', () => undefined);
          child.stdin?.end(encode(data, picture));
        },
        stop: () => { const old = watcher; watcher = undefined; old?.kill(); },
      };
    };
  }
  return undefined;
}
