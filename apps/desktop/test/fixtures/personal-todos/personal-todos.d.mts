export interface FixtureElement {
  ownerDocument: { createElement(tag: string): FixtureElement };
  textContent: string;
  type: string;
  checked: boolean;
  append(...children: FixtureElement[]): void;
  replaceChildren(...children: FixtureElement[]): void;
  setAttribute(name: string, value: string): void;
  addEventListener(name: string, listener: () => void): void;
}
export interface Token { sourcePrincipal: string | null; epoch: number }
export interface Snapshot { sourcePrincipal?: string | null; epoch?: number; rows?: Array<{ kind: string; id: string; title: string; done: boolean; [key: string]: unknown }> }
export function createPersonalTodos(root: FixtureElement, onToggle: (action: { id: string; done: boolean }) => void): {
  switchSession(principal: string | null): Token;
  accept(snapshot: Snapshot, nextState?: 'ready' | 'cached'): boolean;
  offline(token: Token, cache: Snapshot): void;
  fail(token: Token): void;
};
