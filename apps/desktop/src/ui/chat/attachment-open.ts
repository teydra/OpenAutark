import { signal } from '@preact/signals';

/** One open per file at a time; the result stays beside every chip for that file. */
export const attachmentOpens = signal<ReadonlyMap<string, 'busy' | string>>(new Map());
export async function trackedOpen(id: string, open: () => Promise<void>, describe: (error: unknown) => string): Promise<void> {
  if (attachmentOpens.peek().get(id) === 'busy') return;
  attachmentOpens.value = new Map(attachmentOpens.peek()).set(id, 'busy');
  try {
    await open();
    const next = new Map(attachmentOpens.peek()); next.delete(id); attachmentOpens.value = next;
  } catch (error) {
    attachmentOpens.value = new Map(attachmentOpens.peek()).set(id, describe(error));
  }
}
