// What the person presses about the list of their devices (My ID), what is noted beside it, and when this phone speaks at all, as the desktop's
// runtime/person/service.ts without its connections: taking a device out, leaving, beginning.
// - A removal is noted with nobody that knows of it. Whoever sends the list back with it in is noted as one that does (PersonTalk); the page
//   shows who still trusts the removed device.
// - An entry signed here always has its note: the app can end between the two, and then the next start writes the empty one (`mend`).
// - No phone begins by itself, not even one that is alone: two first devices would be two people. It waits for the person's press.
// Owns: those steps and whether My ID runs in this app. Never: who may press (the page of this app alone), telling the others, a connection.
import Foundation

/// Off until joining works on PC and phone, as the desktop's MY_ID_ON. While it is off nothing changes for anybody: no key and no record is
/// made, no connection opened, no timer set, nothing asked, and the page is told nothing of My ID.
enum PersonSwitch {
    static let on = false

    /// The person's runtime, or nil while it is off: everything it is made of is made in `make`. Tests turn it on with `on`.
    static func opens<Runtime>(on: Bool = PersonSwitch.on, _ make: () throws -> Runtime) rethrows -> Runtime? { on ? try make() : nil }
}

struct PersonActs {
    let speaker: PersonSpeaker
    let notes: PersonNotes

    // MARK: whether it speaks

    enum Start { case speaks, joins }

    /// So long a phone that left goes on telling those that do not know it, from the day on it first saw its own leaving. Some may have heard it
    /// from another device and give it no line any more, and some may never come back.
    static let tells: Int64 = 30 * 24 * 3_600_000

    /// Whether this phone speaks as soon as the app runs: it is in a My ID, or it left one and somebody in it does not know that yet (`tells`), or
    /// its word to join went out and no list came. `joins`: for the last one alone (PersonStore.speak). nil: it says nothing to anybody.
    static func start(_ look: PersonLook, _ kept: PersonNotes.Kept, now: Int64) -> Start? {
        if look.is == .in { return .speaks }
        if look.joining?.by != nil { return .joins }
        guard look.is == .left, let me = look.me, let leaving = look.list?.left(me), kept.knows[leaving.mark] != nil,
              now - (look.days[leaving.id]?.seen ?? now) < tells else { return nil }
        return PersonWhom(look, kept, now: now).pins.isEmpty ? nil : .speaks
    }

    /// At every start, before `start` is asked: an entry that takes a device out and was signed here, but has no note beside it, gets the empty one.
    /// Without it nobody could be noted as knowing of a removal, and a phone that left would never say so. Only what is missing is written; a
    /// disk that cannot do it now stops nothing, the next start does it.
    static func mend(_ look: PersonLook, _ notes: PersonNotes) {
        guard look.is == .in || look.is == .left, let me = look.me, let list = look.list else { return }
        let mine = list.entries.filter { entry in
            switch entry {
            case .remove, .leave: return entry.by == me
            case .open, .add: return false
            }
        }.map(\.mark)
        if mine.isEmpty { return }
        notes.change { kept in
            for mark in mine where kept.knows[mark] == nil { kept.knows[mark] = [] }
        }
    }

    // MARK: beginning

    /// The key, or the record, does not open right now. It may in a minute, so nothing is changed.
    static let shut = LinkRefusal("The key of this device can't be opened right now. Try again in a minute.", code: "unavailable")

    /// Before "Yes, this is my first device": throws when it must not happen. True: the phone is in a My ID and leaves that one first (`leave`).
    /// `silent`: why its key does not speak, looked at just now. `instead`: the person was asked and goes on without what is there, also without a
    /// key that only does not open right now. A key that is not here needs that word too: the keychain can say so about one that is, and a new
    /// beginning drops it for good.
    static func leavesFirst(_ look: PersonLook, silent: PersonView.Silent?, instead: Bool, joining: Bool) throws -> Bool {
        if look.is == .newer { throw LinkRefusal(PersonRecord.Unusable.newer.says, code: "unavailable") }
        if joining { throw LinkRefusal("This phone is joining a My ID right now.", code: "conflict") }
        if silent == .sealed, !instead { throw shut }
        if look.is != .in { return false }
        if !instead { throw LinkRefusal("This phone already has a My ID.", code: "conflict") }
        return silent == nil // without its key it cannot sign that it leaves
    }

    /// Begins a My ID of its own, with this phone as the first device. After a record that cannot be used the old one goes aside first.
    static func begins(_ speaker: PersonSpeaker, _ look: PersonLook) throws {
        if look.is == .lost || look.is == .damaged { try speaker.startOver() }
        try speaker.begin()
    }

    // MARK: taking out and leaving

    enum NotRemoved: String {
        /// The list is another one now, so the person has to be asked again.
        case changed
        /// One more would finish the My ID, and a finished list goes to nobody: the others would go on trusting the removed one.
        case full
    }

    /// Takes a device out, with those that only it let in. `mine`: the ones of them that stay; `asked`: the ones the page named (PersonView.falls).
    /// nil: it is done.
    func remove(_ key: PersonKey, mine: [PersonKey], asked: [PersonKey], agent: String? = nil) throws -> NotRemoved? {
        switch try speaker.remove(key, mine: mine, asked: asked) {
        case .changed: return .changed
        case .full: return .full
        case .nothing: throw LinkRefusal("This device is not in your list any more.", code: "not_found")
        case .entry(let entry):
            signed(entry, agent)
            return nil
        }
    }

    /// This phone leaves its My ID. What comes back is what `known` asks for.
    func leave(agent: String? = nil) throws -> PersonEntry {
        let entry = try speaker.leave()
        signed(entry, agent)
        return entry
    }

    /// Whether every one of `there` knows of this leaving, or its line has ended: whoever hears that this phone left ends its line.
    func known(_ leaving: PersonEntry, there: [PersonKey], online: (PersonKey) -> Bool) -> Bool {
        let knows = notes.read().knows[leaving.mark] ?? []
        return there.allSatisfy { knows.contains($0) || !online($0) }
    }

    /// What stands beside an entry signed here: who has heard it, and the agent that did it.
    private func signed(_ entry: PersonEntry, _ agent: String?) {
        notes.change { kept in
            kept.knows[entry.mark] = []
            if let agent = agent { kept.agents[entry.mark] = agent }
        }
    }
}
