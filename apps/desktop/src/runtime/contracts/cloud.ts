// 2.1.107: the cloud machines this PC started and their jobs, as an optional member of RuntimeServices (merged by module
// augmentation, like the other late additions in this folder). Wired in compose/cloud.ts; missing = not wired (fakes).
// Owns: the member declaration. Never: behaviour.

import type { CloudFiles } from '../cloud/files.ts';
import type { FurtherMachines } from '../cloud/further.ts';
import type { CloudJobs } from '../cloud/jobs.ts';
import type { CloudMachines } from '../cloud/machines.ts';

export interface CloudService { machines: CloudMachines; jobs: CloudJobs; further: FurtherMachines; files: CloudFiles }

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** Cloud machines and their jobs: only the Settings row, the cloud.* tools, STATUS.md and devices.list read it; the sync never does. */
    cloud?: CloudService;
  }
}
