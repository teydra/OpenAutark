// Types of test/shards/test-shards.mjs (which test files each shard of a CI round runs).

export type TestSet = 'suite' | 'window';
export type TestTimes = { other: number; files: Record<string, number> };

export const SETS: Record<TestSet, string>;
export function filesOf(set: TestSet): string[];
export function timesOf(set: TestSet): TestTimes;
export function split(files: string[], times: TestTimes, shards: number): { seconds: number; files: string[] }[];
export function timesFromLogs(logs: string[]): Map<string, number>;
