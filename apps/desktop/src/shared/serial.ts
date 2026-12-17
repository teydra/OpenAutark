// One job after the other: the queue a module keeps when two of its writes, captures or pushes must not overlap.
// Owns: the order. Never: retries, times out or swallows a job's error (its caller gets it).

/** Each job starts when the one before it ended, however that one ended. */
export function serialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const next = tail.then(() => job());
    tail = next.catch(() => undefined);
    return next;
  };
}

/** The same order per key; an idle key is forgotten. */
export function keyedQueue(): <T>(key: string, job: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, job: () => Promise<T>): Promise<T> => {
    const next = (tails.get(key) ?? Promise.resolve()).then(job);
    const tail = next.catch(() => undefined);
    tails.set(key, tail);
    void tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return next;
  };
}
