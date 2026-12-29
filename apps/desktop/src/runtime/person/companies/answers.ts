// A tap waits for exactly one answer on one line. A new line, even to the same holder,
// needs a new request. No unsolicited grant reaches the folder.
// Owns: the open asks and their end. Never: chooses a holder or writes a folder.
import { randomBytes } from 'node:crypto';
import { codeLink } from '../../../shared/company/index.ts';
import type { MyLoadNo } from '../../../shared/model/my-id.ts';
import { companyIdOfKey } from '../../company/keys.ts';
import type { Timers } from '../../flow/timers.ts';
import type { PcGrant } from '../../remote/profile-pc.ts';
import type { OwnDevices } from '../own-devices.ts';
import type { Told } from '../talk.ts';
import type { Load } from './ask.ts';

export const QUIET_MS = 45_000;
type Answer = PcGrant | MyLoadNo | 'silent' | 'ended';
type Kind = 'no' | 'wait' | 'loaded';
type Hear = (kind: Kind, message: Told) => void;

interface Request {
  holder: string;
  ms: number;
  signal: AbortSignal;
  current(): boolean;
  make(id: string): Load | undefined;
  send(load: Load): boolean;
}

function reason(body: Record<string, unknown>, key: string): MyLoadNo | 'ended' {
  const { reason, code, above, at } = body;
  switch (reason) {
    case 'gone': case 'claim': case 'loading': case 'busy': case 'late': return { reason };
    case 'accept': case 'removed': case 'below': case 'rights':
      return {
        reason, ...(typeof code === 'string' && (code === companyIdOfKey(key) || code === companyIdOfKey(key, true)) ? { code: codeLink(code, key) } : {}),
        ...(typeof at === 'number' && Number.isFinite(new Date(at).getTime()) ? { at } : {}),
        ...(typeof above === 'string' && above.length <= 60 ? { above } : {}),
      };
    default: return 'ended';
  }
}

export class Answers {
  readonly #waiting = new Map<string, Hear>();
  readonly #off: Array<() => void>;
  readonly #timers: Timers;
  readonly #now: () => number;
  constructor(own: Pick<OwnDevices, 'on'>, timers: Timers, now: () => number) {
    this.#timers = timers;
    this.#now = now;
    this.#off = (['no', 'wait', 'loaded'] as const).map((kind) => own.on(kind, (message) => {
      const id = (message.body as { id?: unknown } | null)?.id;
      if (!message.ask && typeof id === 'string') this.#waiting.get(id)?.(kind, message);
    }));
  }

  stop(): void { for (const off of this.#off) off(); }

  ask(request: Request): Promise<Answer> {
    const { signal, current, holder } = request;
    const timers = this.#timers, now = this.#now;
    const id = randomBytes(16).toString('base64url');
    const end = now() + request.ms;
    let until = now() + QUIET_MS;
    let pending: ReturnType<Timers['set']> | undefined;
    let sent: Load | undefined;
    return new Promise((resolve) => {
      const done = (answer: Answer) => {
        if (!this.#waiting.delete(id)) return;
        if (pending !== undefined) timers.clear(pending);
        signal.removeEventListener('abort', abort);
        resolve(answer);
      };
      const abort = () => done('ended');
      const live = () => {
        if (signal.aborted || !current() || now() >= end) { abort(); return false; }
        if (now() >= until) { done('silent'); return false; }
        return true;
      };
      this.#waiting.set(id, (kind, { from, body }) => {
        if (!sent || from !== holder) return;
        try {
          if (!live()) return;
          if (kind === 'wait') { until = now() + QUIET_MS; return; }
          if (kind === 'no') { done(reason(body as Record<string, unknown>, sent.company)); return; }
          const { grant, holder: pc } = body as PcGrant;
          done({ grant, holder: pc }); // followCompany still checks the ticket, holder and company
        } catch { abort(); }
      });
      signal.addEventListener('abort', abort);
      const look = () => {
        try {
          if (!live()) return;
          if (!sent) {
            const load = request.make(id);
            if (load) {
              sent = load;
              if (!request.send(load)) sent = undefined;
            }
          }
          if (this.#waiting.has(id)) pending = timers.set(look, Math.max(1, Math.min(300, until - now(), end - now())));
        } catch { abort(); }
      };
      look();
    });
  }
}
