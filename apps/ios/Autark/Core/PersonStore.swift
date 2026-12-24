// This phone in its person's My ID, as the desktop's runtime/person/store.ts: one key and one list for the whole app, for all companies of
// that person here. Anyone may look; the key speaks and the list changes only through the Speaker (PersonSpeaker). The desktop's lock is
// missing here on purpose: only one process of the app exists, and in it one object holds this store.
// Owns: who may speak. Never: the rule itself (PersonList), any connection.
import Foundation

final class PersonStore {
    enum Spoken {
        case speaker(PersonSpeaker)
        /// The key cannot be opened right now. Ask again later; until then nothing is written and no key is made.
        case sealed
        /// The record is here and its key is not, as when the files came from another phone. The person decides.
        case copied
    }

    /// What the devices tell each other beside the signed list lies beside the record (PersonNotes).
    let files: PersonFiles
    private let vault: PersonVault
    private let clock: () -> Int64
    private let record: PersonRecord

    init(files: PersonFiles, vault: PersonVault, clock: @escaping () -> Int64 = Clock.nowMs) {
        self.files = files
        self.vault = vault
        self.clock = clock
        record = PersonRecord(files)
    }

    /// What this device is now. Needs no key. Throws when the record cannot be read at the moment.
    func look() throws -> PersonLook { PersonLook(try record.look()) }

    /// Speaks for this device. With `anew` a key that does not open does not stand in the way: it stays silent, and this device can begin anew
    /// or join with a new key. That is the person's decision, so it is never the default. `joins`: this device is in no My ID and waits for a list
    /// that has its new key in it (PersonActs.start); then only that key has to open. While it is shut the answer is `sealed`, however it was asked:
    /// a speaker without it would make another one in its place. `copied` to `joins`: that key is not here.
    func speak(anew: Bool = false, joins: Bool = false) throws -> Spoken {
        try record.alone {
            var now: PersonOwn?
            var next: PersonOwn?
            var silent = false
            let looked = try record.look()
            if case .here(let snapshot) = looked {
                if let row = snapshot.now {
                    switch PersonOwn.opened(row.key, in: vault) {
                    case .own(let own): now = own
                    case .sealed where !anew && !joins: return .sealed
                    case .copied where !anew && !joins: return .copied
                    case .sealed, .copied: silent = true
                    }
                }
                if let row = snapshot.next {
                    switch PersonOwn.opened(row.key, in: vault) {
                    case .own(let own): next = own
                    // Another device may have let this key in already, and it is all this one has: shut means wait. A device that is in needs none.
                    case .sealed where !anew && row.root != nil && PersonLook(looked).is != .in: return .sealed
                    case .copied where !anew && joins && row.root != nil: return .copied
                    case .sealed, .copied: break // as good as none: the next join makes a new one
                    }
                }
            }
            return .speaker(PersonSpeaker(record: record, vault: vault, clock: clock, now: now, next: next, silent: silent))
        }
    }
}
