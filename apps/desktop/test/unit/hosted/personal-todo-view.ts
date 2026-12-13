import assert from 'node:assert/strict';
import { mountPersonalTodos } from '../../fixtures/personal-todos/main.ts';

// Just the list, label and native control used by the standalone fixture.
export function renderList() {
  const renders: string[][] = [];
  class Element {
    tag: string;
    children: Element[] = [];
    type = '';
    disabled = false;
    checked = false;
    textContent = '';
    onchange?: () => Promise<void>;
    constructor(tag: string) { this.tag = tag; }
    setAttribute(name: string, value: string) { assert.deepEqual([name, value], ['role', 'alert']); }
    append(...items: (Element | string)[]) {
      for (const item of items) {
        if (typeof item === 'string') this.textContent += item;
        else this.children.push(item);
      }
    }
    remove() {
      list.children.splice(list.children.indexOf(this), 1);
      renders.push(shown());
    }
  }
  const shown = (): string[] => list.children.map((li) => li.children[0].textContent);
  const list = {
    children: [] as Element[],
    ownerDocument: { createElement: (tag: string) => new Element(tag) },
    replaceChildren() { this.children = []; renders.push(shown()); },
    append(item: Element) { this.children.push(item); renders.push(shown()); },
  };
  function control(index = 0) {
    const [label, error] = list.children[index].children;
    const [box] = label.children;
    assert.deepEqual([label.tag, box.tag, box.type], ['label', 'input', 'checkbox']);
    return { box, error, check: () => { box.checked = true; return box.onchange!(); } };
  }
  const view = mountPersonalTodos(list as unknown as HTMLUListElement);
  assert.deepEqual(renders, [[]], 'first render clears the list before any read');
  return { view, renders, shown, control };
}
