// How often a job has put a saved password in and sent it: a site that refuses it must not lock the account.
// Owns: these counts for each place and login, for as long as the job runs. Never: holds a value, or presses anything.

/** So often a password goes into a place, and so often it is sent there. */
export const TRIES = 2;

/** The key that sends a form, whatever its button is called. */
export const ENTER = '';

export class LoginTries {
  private readonly filled = new Map<string, number>();
  /** The password put in last at a place: it is the one a button there sends. */
  private readonly last = new Map<string, string>();
  private readonly sent = new Map<string, Map<string, number>>();

  fill(place: string, ref: string): void {
    const key = `${place} ${ref}`;
    this.filled.set(key, this.fills(place, ref) + 1);
    this.last.set(place, key);
  }

  fills(place: string, ref: string): number { return this.filled.get(`${place} ${ref}`) ?? 0; }

  /** Has this job put a password in here? */
  has(place: string): boolean { return this.last.has(place); }

  /** A button was pressed, or Enter, while the password stood in its field. */
  send(place: string, by: string): void {
    const key = this.last.get(place);
    if (key === undefined) return;
    const counts = this.sent.get(key) ?? new Map<string, number>();
    this.sent.set(key, counts.set(by, (counts.get(by) ?? 0) + 1));
  }

  /** How often this button may have sent it already. Which one sends is not known, so Enter counts for each, and each for Enter. */
  sends(place: string, by: string): number {
    const counts = this.sent.get(this.last.get(place) ?? '') ?? new Map<string, number>();
    const enter = counts.get(ENTER) ?? 0;
    if (by !== ENTER) return enter + (counts.get(by) ?? 0);
    return enter + Math.max(0, ...[...counts].filter(([name]) => name !== ENTER).map(([, count]) => count));
  }
}
