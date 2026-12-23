// RPC contract part (2.1.107): the cloud machine's row in Settings › Devices. Handlers: runtime/rpc/handlers/cloud.ts.
// Merged into Methods by module augmentation (split from methods.ts by area).
// Owns: these method shapes. Never: behaviour, or the machine's key (CloudMachineView has none).

import type { CloudLineView, CloudMachineView } from '../model/cloud-machine.ts';

declare module '../api/methods.ts' {
  interface Methods {
    'cloud.list': { params: void; result: CloudMachineView[] };
    'cloud.line': { params: void; result: CloudLineView };
    /** How many machines Autark may run side by side (the person's word); above 1 it starts further ones by itself. */
    'cloud.allow': { params: { machines: number }; result: CloudLineView };
    /** Opens Claude Code in a window on this PC, where the person answers its questions: the first machine, or the one named. One that is there stays as it is, a failed one starts anew. */
    'cloud.start': { params: { id?: string } | void; result: CloudMachineView };
    /** Looks at the machine once, now. */
    'cloud.check': { params: { id: string }; result: CloudMachineView };
    'cloud.rename': { params: { id: string; name: string }; result: CloudMachineView };
    /** Forgets the machine here; its open jobs fail. The session stays in the person's Claude account. */
    'cloud.remove': { params: { id: string }; result: { ok: true } };
  }
}
