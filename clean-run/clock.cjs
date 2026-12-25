// Moves the clock of one Node process (every thread of it) by the number of milliseconds that stands in the file
// CLEAN_RUN_CLOCK names. Loaded with `node --require ./clock.cjs …`, so the product under test stays unchanged.
// (--require and not --import: a worker made from a string does not get an --import, seen on Node 24.18.)
// Only Date is moved. performance.now(), timers and the times of files on disk stay real; the README names what follows.
const { appendFileSync, readFileSync } = require('node:fs');
const { isMainThread, threadId } = require('node:worker_threads');

const file = process.env.CLEAN_RUN_CLOCK;
if (file) {
  const RealDate = globalThis.Date;
  const realNow = RealDate.now.bind(RealDate);
  let offset = 0;
  const read = () => {
    try {
      const text = readFileSync(file, 'utf8');
      const value = Number(text);
      if (text !== '' && Number.isFinite(value)) offset = value;
    } catch { /* being replaced: the next look finds it */ }
  };
  read();
  setInterval(read, 50).unref();

  const now = () => realNow() + offset;
  function Shifted(...args) {
    if (!new.target) return new RealDate(now()).toString();
    return Reflect.construct(RealDate, args.length ? args : [now()], new.target === Shifted ? RealDate : new.target);
  }
  Object.defineProperty(Shifted, 'name', { value: 'Date' });
  Object.defineProperty(Shifted, 'length', { value: 7 });
  Shifted.prototype = RealDate.prototype;
  Object.defineProperty(RealDate.prototype, 'constructor', { value: Shifted, writable: true, configurable: true });
  Shifted.now = now;
  Shifted.parse = RealDate.parse;
  Shifted.UTC = RealDate.UTC;
  globalThis.Date = Shifted;
  // Which threads run on the moved clock: the driver prints it, so a thread that was left out would show.
  try { appendFileSync(`${file}.threads`, `${process.pid} ${isMainThread ? 'main' : `worker ${threadId}`}\n`); } catch { /* only a note */ }
}
