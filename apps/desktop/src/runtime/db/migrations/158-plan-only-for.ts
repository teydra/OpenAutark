// Whose alone a plan login is, in a company with several CEOs (accounts/only-me.ts): JSON { ref?, was?, at } – the person's
// record id while it is "Only me", whose it was once it is opened to others, and when that was chosen. NULL: nobody chose.
// this_pc_only alone keeps a plan from the members' PCs, as before; an older app leaves this column out of what it sends.
export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN only_for TEXT;
`;
