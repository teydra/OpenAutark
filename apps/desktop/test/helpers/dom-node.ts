// As much of the DOM as Preact touches when a test draws real components without a browser: a tree, attributes, listeners.
// Owns: that stand-in. Never: layout, styles or a browser's own behaviour (test/e2e).

export class Node {
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  attributes: Record<string, string> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  scrollTop = 0;
  scrollHeight = 0;
  localName: string;
  data: string;
  nodeType: number;
  private listeners = new Map<string, (event: object) => void>();
  constructor(localName: string, data = '') { this.localName = localName; this.data = data; this.nodeType = localName === '#text' ? 3 : 1;
    // Not printed by a failed assertion: over the parent it would spell out the whole page with Preact's tree, over 2 GB, and the
    // machine dies before it says what failed.
    Object.defineProperty(this, 'parentNode', { value: null, writable: true, enumerable: false });
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? String(this.data) : this.childNodes.map((child) => child.textContent).join(''); }
  contains(other: Node | null): boolean { for (let at = other; at; at = at.parentNode) if (at === this) return true; return false; }
  insertBefore(child: Node, before: Node | null) {
    child.parentNode?.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : -1;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, child);
    child.parentNode = this;
    return child;
  }
  appendChild(child: Node) { return this.insertBefore(child, null); }
  removeChild(child: Node) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; return child; }
  setAttribute(name: string, value: string) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  addEventListener(type: string, listener: (event: object) => void) { this.listeners.set(type, listener); }
  removeEventListener(type: string) { this.listeners.delete(type); }
  /** What a person does to it: calls the listener as the browser would. */
  fire(type: string, event: object = {}) { this.listeners.get(type)?.call(this, { type, currentTarget: this, ...event }); }
  /** Everything of one tag below, in order. */
  all(localName: string): Node[] { return this.childNodes.flatMap((child) => [...(child.localName === localName ? [child] : []), ...child.all(localName)]); }
}
export const tinyDocument = { createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data) };
