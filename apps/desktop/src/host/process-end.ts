// Ending this process without Node's own hang (nodejs/node#64274, 24.12.2026: repaired in 26.15.1, in no Node 24 up to 24.24.0).
// process.exit() waits for V8's helper threads, and one that is compiling just then and needs a garbage collection waits for the
// main thread: neither goes on, and whoever started this process never hears its code. A process that has nothing left to do
// ends another way, and that one cannot hang.
// Owns: saying the code and letting go. Never: for a stop while work still runs – what is under way goes on until LEFTOVER_MS.

/** What still holds the process open after this long is cut off after all. */
const LEFTOVER_MS = 500;

/** Ends with `code` as soon as nothing is left to do; the caller starts nothing more. */
export function endWith(code: number): void {
  process.exitCode = code;
  process.stdin.destroy(); // a pipe nobody closes would hold it alone
  setTimeout(() => process.exit(code), LEFTOVER_MS).unref();
}
