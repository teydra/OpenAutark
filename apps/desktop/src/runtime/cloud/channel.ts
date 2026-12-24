// How Autark reaches a cloud machine, whoever runs it: open one, hand it a message, look at what it proves. The one channel
// today is Claude Code's own cloud session (cloud/claude/channel.ts); tests use a fake.
// Owns: the interface and CloudError, the fault every channel sorts its failures into. Never: I/O, or what a message says
// (cloud/messages.ts).

import type { CloudMachine, MachineWhy } from '../../shared/model/cloud-machine.ts';
import type { Transcript } from './claude/transcript.ts';

export interface MachineChannel {
  /** Opens a machine from the repository in `folder` and answers with its session once it exists. The person may have to answer questions meanwhile.
   *  `quiet`: nobody asked for it just now, so it keeps out of the person's way until it needs them. `still`: whether it is wanted yet,
   *  asked as the last thing before anything opens; if not, nothing was started and the answer is undefined. */
  start(machine: CloudMachine, folder: string, first: string, quiet?: boolean, still?: () => boolean): Promise<string | undefined>;
  /** Hands over one message; it is queued there when this resolves. */
  send(machine: CloudMachine, text: string): Promise<void>;
  /** What the machine has proved so far. Wakes nothing and costs nothing. */
  look(machine: CloudMachine): Promise<Transcript>;
}

/** signed_out and limit: the plan. gone: the session does not exist any more. offline: no way through now. other: the CLI's own words. */
export type CloudFault = 'signed_out' | 'limit' | 'gone' | 'offline' | 'other';

export class CloudError extends Error {
  readonly fault: CloudFault;
  readonly why?: MachineWhy;
  /** When a used-up plan is free again. */
  readonly freeAt?: number;
  /** Provably nothing left this PC. Without it the machine may have taken the message all the same. */
  readonly unsent?: true;
  constructor(fault: CloudFault, message: string, more: { why?: MachineWhy; freeAt?: number; unsent?: true } = {}) {
    super(message);
    this.name = 'CloudError';
    this.fault = fault;
    this.why = more.why;
    this.freeAt = more.freeAt;
    this.unsent = more.unsent;
  }
}
