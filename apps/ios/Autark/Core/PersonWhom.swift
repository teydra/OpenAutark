// Whom this device keeps in touch with (My ID), as the desktop's runtime/person/whom.ts: the devices that are in; those that are out and have
// not heard it; and, for a device that left by itself, the ones that do not know yet. The meeting server takes `most` of them and brings two
// devices together only when each names the other.
// A person with more than that is rare, but a stolen device can let in two hundred keys, and none of the others may be crowded out for good.
// So then the first half stays: the devices that are in, longest known here first. The rest share the other half and change places every
// `turn`. Which ones come up is a number both sides of a pair work out alike (`drawn`), so they name each other at the same time.
// Owns: that choice. Never: who is in (PersonList), the lines.
import Foundation

struct PersonWhom {
    struct Pin: Equatable {
        let fp: String
        let pub: PersonKey

        init(_ key: PersonKey) {
            fp = Crypto.fingerprint(key.bytes)
            pub = key
        }
    }

    /// What the meeting server takes as one device's peers.
    static let most = 64
    static let turn: Int64 = 600_000

    /// This device's key and its fingerprint; nil and '' without a record.
    let me: PersonKey?
    let fp: String
    /// Those that are in first.
    let pins: [Pin]
    /// Who is in, by this device's list.
    let there: Set<PersonKey>
    /// When others come up; nil: there is room for all.
    let next: Int64?
    /// This device is in itself. One that left is not, and its pins are those that do not know it yet.
    var isIn: Bool { me.map { there.contains($0) } ?? false }

    init(_ look: PersonLook, _ notes: PersonNotes.Kept, now: Int64) {
        me = look.me
        fp = look.me.map { Crypto.fingerprint($0.bytes) } ?? ""
        guard let list = look.list, let me = look.me else {
            there = []
            pins = []
            next = nil
            return
        }
        let standing = list.standing
        there = standing.now
        let keys = standing.finished == nil ? PersonWhom.keys(list, me, standing, notes) : []
        if keys.count <= PersonWhom.most {
            pins = keys.map { Pin($0) }
            next = nil
            return
        }
        let since = PersonWhom.since(list, look.days)
        let known = keys.filter { standing.now.contains($0) }.enumerated().sorted { a, b in // of the same day: nearest to the first device
            let one = since[a.element] ?? 0, other = since[b.element] ?? 0
            return one == other ? a.offset < b.offset : one < other
        }
        let stay = known.prefix(PersonWhom.most / 2).map(\.element)
        let turn = now / PersonWhom.turn
        let rest = keys.filter { !stay.contains($0) }.map { key in (key: key, at: PersonWhom.drawn(me.text, key.text, turn)) }.sorted { $0.at < $1.at }
        let up = rest.prefix(PersonWhom.most - stay.count).map(\.key)
        pins = (stay + up).map { Pin($0) }
        next = (turn + 1) * PersonWhom.turn
    }

    private static func keys(_ list: PersonList, _ me: PersonKey, _ standing: PersonList.Standing, _ notes: PersonNotes.Kept) -> [PersonKey] {
        let others = list.order.filter { $0 != me }
        let inside = others.filter { standing.now.contains($0) }
        if standing.now.contains(me) {
            return inside + others.filter { !standing.now.contains($0) && notes.told[$0] == nil && list.removed($0) }
        }
        guard let leaving = list.left(me) else { return [] }
        let know = notes.knows[leaving.mark] ?? []
        return inside.filter { !know.contains($0) }
    }

    /// Since when each device is known here.
    private static func since(_ list: PersonList, _ days: [String: PersonRecord.Seen]) -> [PersonKey: Int64] {
        var since = [PersonKey: Int64]()
        for entry in list.entries {
            if let key = entry.key { since[key] = min(since[key] ?? Int64.max, days[entry.id]?.seen ?? 0) }
        }
        return since
    }

    /// The same on both sides: SHA-256, in hex, of the two keys in their order as text and the number of the turn, a line each.
    static func drawn(_ one: String, _ other: String, _ turn: Int64) -> String {
        let text = "\([one, other].sorted().joined(separator: "\n"))\n\(turn)"
        return Crypto.hex(Crypto.sha256(Crypto.utf8(text)))
    }
}

extension PersonList {
    /// Everybody who was ever in, nearest to the first device first.
    var order: [PersonKey] { Walk(from: [open.key], PersonList.lets(entries)).order }

    /// The device's own word that it left.
    func left(_ key: PersonKey) -> PersonEntry? {
        entries.first { entry in
            if case .leave(let leave) = entry { return leave.by == key }
            return false
        }
    }

    /// Somebody took it out; a device that only left by itself knows that.
    func removed(_ key: PersonKey) -> Bool {
        left(key) == nil || entries.contains { entry in
            if case .remove(let removal) = entry { return removal.out.contains(key) }
            return false
        }
    }
}
