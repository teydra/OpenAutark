// "Close programs nobody uses" in the PC's settings (19.12.2026, PcBehavior.tsx): what its hint says, as a pure function.
// Owns: these words. Never: decides what closes (runtime/system/unused-programs.ts).

/** `pc`: the PC as this screen calls it (place.ts thePc); `decides`: the company is in a mode in which Autark decides itself;
 * `last`: the last cleaning that closed something (SystemInfo.lastCleanup), `when` in words. */
export function cleanHint(pc: string, decides: boolean, last: { names: string[]; when: string } | undefined): string {
  if (!decides) return 'Works in Trust AI and Full Autark';
  const before = last ? `. Last: ${last.names.join(', ')}, ${last.when} (logs/pc-cleanup.md)` : '';
  return `When memory is short and nobody used ${pc} for 30 minutes${before}`;
}
