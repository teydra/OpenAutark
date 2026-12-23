// Owns: the few built-ins the page and its libraries call that an older phone's WebView lacks (3.1.59: Android 12 came with
// Chrome 91, and "Something went wrong" was a missing .at()): at (92), Object.hasOwn (93), findLast (97), replaceChildren
// (86). index.html loads it before main.js (its chunks run before its own body). The app stops only engines below 85, which cannot read the script (WebViewAge.java).
// Never: replaces one the browser has, or fills in what only a lazy part needs.

type Items = ArrayLike<unknown>;
type Test = (item: unknown, index: number, all: Items) => unknown;

function at(this: Items, index: number): unknown {
  const whole = Math.trunc(index) || 0;
  return this[whole < 0 ? this.length + whole : whole];
}
function findLastIndex(this: Items, test: Test, self?: unknown): number {
  for (let i = this.length - 1; i >= 0; i--) if (test.call(self, this[i], i, this)) return i;
  return -1;
}
function findLast(this: Items, test: Test, self?: unknown): unknown {
  const index = findLastIndex.call(this, test, self);
  return index < 0 ? undefined : this[index];
}
function replaceChildren(this: ParentNode, ...nodes: (Node | string)[]): void {
  while (this.lastChild) this.removeChild(this.lastChild);
  this.append(...nodes);
}

/** Adds each function `target` does not have, hidden from for…in like the browser's own. */
export function fillIn(target: object, missing: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(missing))
    if (!(name in target)) Object.defineProperty(target, name, { value, writable: true, configurable: true });
}

const typed = Object.getPrototypeOf(Int8Array.prototype) as object;
export const lists = { at, findLast, findLastIndex };
fillIn(Array.prototype, lists);
fillIn(typed, lists);
fillIn(String.prototype, { at });
fillIn(Object, { hasOwn: (target: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(target, key) });
if (typeof Element !== 'undefined') for (const kind of [Element, Document, DocumentFragment]) fillIn(kind.prototype, { replaceChildren });
