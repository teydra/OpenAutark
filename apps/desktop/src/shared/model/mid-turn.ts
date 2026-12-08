// Owns: the receipt state derived from the running turn and its journal evidence.

export type MidTurnState = 'pending' | 'taken' | 'next';

export function midTurnState(delivery: { running: boolean; held: boolean; taken: boolean }): MidTurnState {
  return delivery.taken ? 'taken' : delivery.running && !delivery.held ? 'pending' : 'next';
}
