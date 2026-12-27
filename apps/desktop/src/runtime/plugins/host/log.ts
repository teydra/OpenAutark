// What a plugin prints, in a file of its own: <data>/logs/plugins/<plugin>.log, each line with its time. The file is cut at a
// size and the one before it is kept (<plugin>.log.old), so a plugin that prints without end fills no disk; when it prints
// faster than the disk writes, lines are left out and the log says how many.
// Owns: that file. Never: what is worth printing.

import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const MAX_FILE = 1024 * 1024;
const MAX_WAITING = 256 * 1024;
const MAX_TEXT = 8000;

/** Both files of a removed plugin; one that something still holds stays. */
export async function forgetLog(logDir: string, id: string): Promise<void> {
  for (const end of ['.log', '.log.old']) await rm(path.join(logDir, `${id}${end}`), { force: true }).catch(() => undefined);
}

const two = (n: number): string => String(n).padStart(2, '0');
function time(): string {
  const now = new Date();
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`;
}

export class PluginLog {
  readonly file: string;
  private readonly max: number;
  private readonly mask: (text: string) => string;
  private waiting: string[] = [];
  private bytes = 0;
  private leftOut = 0;
  private size: number | undefined;
  private work: Promise<void> | undefined;

  /** `mask` takes the keys out of a line before it is kept anywhere. */
  constructor(file: string, max: number = MAX_FILE, mask: (text: string) => string = (text) => text) { this.file = file; this.max = max; this.mask = mask; }

  line(said: string): void {
    if (!said.trim()) return;
    if (this.bytes > MAX_WAITING) { this.leftOut++; return; }
    const text = this.mask(said);
    const row = `${time()} ${text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)} …` : text}\n`;
    this.waiting.push(row);
    this.bytes += Buffer.byteLength(row);
    this.begin();
  }

  private begin(): void {
    this.work ??= this.write().finally(() => { this.work = undefined; if (this.waiting.length) this.begin(); });
  }

  /** Once everything said so far is in the file. */
  async flush(): Promise<void> { while (this.work) await this.work; }

  /** Never fails: a log that cannot be written must not stop the plugin. */
  private async write(): Promise<void> {
    try {
      if (this.size === undefined) {
        await mkdir(path.dirname(this.file), { recursive: true });
        this.size = await stat(this.file).then((s) => s.size, () => 0);
      }
      while (this.waiting.length || this.leftOut) {
        if (this.leftOut) { this.waiting.push(`${time()} (${this.leftOut} more lines were printed too fast and are left out)\n`); this.leftOut = 0; }
        const text = this.waiting.join('');
        this.waiting = [];
        this.bytes = 0;
        if (this.size > 0 && this.size + text.length > this.max) {
          const old = this.file + '.old'; // A live log always ends in .log.
          await rm(old, { force: true });
          await rename(this.file, old);
          this.size = 0;
        }
        await appendFile(this.file, text);
        this.size += Buffer.byteLength(text);
      }
    } catch { this.waiting = []; this.bytes = 0; this.size = undefined; }
  }
}
