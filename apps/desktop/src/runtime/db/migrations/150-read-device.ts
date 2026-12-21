// Migration 150 (21.12.2026): where a person read. Lines with seq in (read_device_from, read_device_to] of a chat were read on
// read_device (a devices row id) – the last run of reads on one device; every other line's device is unknown, and the receipt
// says the user alone then, never a guess (context/read-receipts.ts). Moved by chat/conversation-repo.ts advanceRead.
export const sql = /* sql */ `
ALTER TABLE members ADD COLUMN read_device TEXT;
ALTER TABLE members ADD COLUMN read_device_from INTEGER;
ALTER TABLE members ADD COLUMN read_device_to INTEGER;
`;
