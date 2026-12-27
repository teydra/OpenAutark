// The two readers in emulator-anr.mjs, for their unit tests.
export function lastHang(log: string, app: string): { line: string; file?: string; pid?: string } | undefined;
export function ownThreads(report: string, app: string, pid: string | undefined): string | undefined;
export function mainThread(report: string, app: string, pid: string | undefined): string | undefined;
