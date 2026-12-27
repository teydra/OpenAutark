// An attachment can in turn contain another attachment. Limit the open chain as well as each archive individually.
// Owns: the budget still available under a file (including automatic previews). Never: holds the file alive.

import { CannotShow, type ViewFile } from '../view-file.ts';

type Budget = { depth: number; left: number };
const inside = new WeakMap<ViewFile, Budget>();
const root = { depth: 0, left: 192 * 1024 * 1024 };

export function remaining(file: ViewFile): number {
  const { depth, left } = inside.get(file) ?? root;
  if (depth >= 8) throw new CannotShow('Too many files are packed inside one another.');
  return left;
}

export function nested(parent: ViewFile, child: ViewFile): ViewFile {
  // Inline views forward onOpen through their parents. Keep the innermost (strictest) count.
  if (inside.has(child)) return child;
  const left = remaining(parent) - child.blob.size;
  if (left < 0) throw new CannotShow('Together these files are too large to open here.');
  const result = { ...child };
  inside.set(result, { depth: (inside.get(parent) ?? root).depth + 1, left });
  return result;
}
