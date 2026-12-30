// One invented saved login, for the jobs that sign in: in the browser, on a phone, on a PC. No real account.
// Its own masking is left out on purpose: the job itself has to keep the values back.
export const USER = 'mara.lind';
export const PASSWORD = 'geheim!7k';

/** The company's secrets with this one login in them. `used`: which value was read for which place. */
export function vault(source?: string) {
  const group = { id: 'g1', label: 'Shop', kind: 'login' };
  const used: string[] = [];
  return {
    used,
    secrets: {
      redact: (text: string) => text,
      groups: () => [{ ...group, ...(source ? { source } : {}), createdAt: 1 }],
      list: () => [
        { id: 'u1', label: 'Shop', kind: 'text', field: 'username', group, createdAt: 1 },
        { id: 'p1', label: 'Shop', kind: 'password', field: 'password', group, createdAt: 1 },
      ],
      use: async (id: string, _agent: string, place?: string) => { used.push(`${id} ${place}`); return id === 'u1' ? USER : PASSWORD; },
    },
  };
}
