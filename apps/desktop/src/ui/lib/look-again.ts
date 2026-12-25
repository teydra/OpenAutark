// An open page that looks at the runtime again and again. The next question goes out a while after the answer, never beside it:
// a page that asked by the clock while each answer took longer than its beat kept a whole company from answering (6.1.42).
// Owns: that rhythm. Never: the first question, which the page asks itself.

/** Asks `ms` after each answer (a refusal counts as one) and not while the window is hidden, until the returned function ends it. */
export function lookAgain<T>(ask: () => Promise<T>, show: (answer: T) => void, ms: number): () => void {
  let open = true;
  let timer: ReturnType<typeof setTimeout>;
  const later = () => { timer = setTimeout(() => void look(), ms); };
  const look = async () => {
    try {
      if (document.visibilityState === 'visible') {
        const answer = await ask();
        if (open) show(answer);
      }
    } catch { /* the next look may get an answer */ }
    if (open) later();
  };
  later();
  return () => { open = false; clearTimeout(timer); };
}
