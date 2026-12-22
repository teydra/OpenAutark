// Prepended to app/runtime-cli.mjs only (scripts/build.mjs, target cli, as a banner: no imports or exports here): Node 22 has no global DisposableStack, which
// `using leases = new DisposableStack()` needs (accounts/home-access.ts, devices/sync/tables.ts, root/person.ts …).
// Electron's Node 24 has it, so this does nothing there. Only what the runtime uses: use, adopt, defer, move, dispose.
// Errors as the spec has them: the last error thrown wins, earlier ones become its `suppressed`.
if (typeof globalThis.DisposableStack !== 'function') {
  const dispose = Symbol.dispose ?? Symbol.for('Symbol.dispose');
  const suppressed = (error, earlier, message) => {
    if (typeof SuppressedError === 'function') return new SuppressedError(error, earlier, message);
    const e = new Error(message); e.name = 'SuppressedError'; e.error = error; e.suppressed = earlier; return e;
  };
  class DisposableStack {
    #list = [];
    #disposed = false;
    get disposed() { return this.#disposed; }
    #open() { if (this.#disposed) throw new ReferenceError('DisposableStack already disposed'); }
    use(value) {
      this.#open();
      if (value === null || value === undefined) return value;
      const fn = value[dispose];
      if (typeof fn !== 'function') throw new TypeError('The value is not disposable');
      this.#list.push(() => fn.call(value));
      return value;
    }
    adopt(value, onDispose) {
      this.#open();
      if (typeof onDispose !== 'function') throw new TypeError('onDispose is not a function');
      this.#list.push(() => onDispose(value));
      return value;
    }
    defer(onDispose) {
      this.#open();
      if (typeof onDispose !== 'function') throw new TypeError('onDispose is not a function');
      this.#list.push(() => onDispose());
    }
    move() {
      this.#open();
      const next = new DisposableStack();
      next.#list = this.#list;
      this.#list = [];
      this.#disposed = true;
      return next;
    }
    dispose() {
      if (this.#disposed) return;
      this.#disposed = true;
      const list = this.#list;
      this.#list = [];
      let failed = false, error;
      for (let i = list.length - 1; i >= 0; i--) {
        try { list[i](); } catch (e) { error = failed ? suppressed(e, error, 'An error was suppressed during disposal.') : e; failed = true; }
      }
      if (failed) throw error;
    }
    [dispose]() { this.dispose(); }
  }
  Object.defineProperty(DisposableStack.prototype, Symbol.toStringTag, { value: 'DisposableStack', configurable: true });
  Object.defineProperty(globalThis, 'DisposableStack', { value: DisposableStack, writable: true, configurable: true });
}
