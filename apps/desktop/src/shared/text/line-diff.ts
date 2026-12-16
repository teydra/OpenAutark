// What two snapshots of a page differ in, for both browser drivers (runtime/browser/diff.ts, main/side-driver/snapshot.ts):
// the lines compared as a multiset.
// Owns: that comparison. Never: cleans lines or words the change list – each driver does.

/** Lines of `a` not matched by a line of `b` (multiset difference), in `a`'s order. */
function minus(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const line of b) left.set(line, (left.get(line) ?? 0) + 1);
  return a.filter((line) => {
    const n = left.get(line) ?? 0;
    if (n > 0) left.set(line, n - 1);
    return n === 0;
  });
}

export function lineDiff(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  return { added: minus(after, before), removed: minus(before, after) };
}
