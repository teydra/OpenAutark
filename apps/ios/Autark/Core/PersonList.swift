// Who belongs to a person's devices (My ID): the rule over the entries of PersonEntries.swift, with the same answers as the desktop's
// apps/desktop/src/shared/person/list.ts (vectors: Tests/CoreTests/PersonVectors.swift).
// 1. Ever in is every device with a chain of `add` from the first one. Removals play no part here.
// 2. A `remove` counts when its signer was ever in, also when the signer is out by now. It takes out the keys it names and everything
//    they let in, further and further down; the walk stops at the signer and at the keys it says stay.
// 3. A `leave` takes out the one who signs it, nobody else.
// 4. In is ever in, minus all of that.
// Nothing asks for the order, so the same entries give the same list everywhere, without a question and without a conflict.
// A list has one `open`, the one it began with: whoever kept R's private half could otherwise begin it a second time.
// A list that reaches a limit is finished: it takes nothing more, and nobody is let in or trusted by it. A finished list goes to
// nobody, so no device signs the entry that would finish its own list: `room` for an `add`, `mayRemove` for a `remove`.
// A list is always closed: every signer in it was ever in. So a device hands over its whole list, never a part.
// Owns: the rule, joining two lists, the limits. Never: checks a signature (PersonEntries), decides from whom (PersonTaking).
import Foundation

/// The entries of one person as a device holds them, each checked and of one R. It only ever grows.
struct PersonList: Equatable {
    /// Removals one device may sign; the one that reaches it finishes this My ID.
    static let maxRemovals = 50
    /// Removals in the whole list; reaching it finishes this My ID too. Without it 199 made-up devices could fill every disk.
    static let maxRemovalsInAll = 400

    let open: PersonEntry.Open
    /// All of them, `open` first.
    private(set) var entries: [PersonEntry]

    /// A list that begins with `open`.
    init(_ open: PersonEntry.Open) {
        self.open = open
        entries = [.open(open)]
    }

    /// A list as a device stored it, each entry checked: itself when `joined` could have made it, else nil.
    static func restored(_ entries: [PersonEntry]) -> PersonList? {
        guard case .open(let open)? = entries.first, Set(entries.map(\.id)).count == entries.count else { return nil }
        var list = PersonList(open)
        list.entries = entries
        let ever = list.reached
        for entry in entries.dropFirst() {
            guard list.belongs(entry), let by = entry.by, ever.contains(by) else { return nil }
        }
        return list
    }

    // MARK: who is in

    enum Finish: String { case devices, removals }

    /// `finished`: this list reached a limit. Then `now` is only what it last said, and nobody in it may be trusted any more.
    struct Standing {
        let ever: Set<PersonKey>
        let now: Set<PersonKey>
        let finished: Finish?

        /// Whether `one` and `other` are both in, by a list that is not finished: the only ones who may exchange anything.
        func together(_ one: PersonKey, _ other: PersonKey) -> Bool { finished == nil && one != other && now.contains(one) && now.contains(other) }
    }

    /// Who was ever in, who is in, and whether the list is finished. Worked out anew each time.
    var standing: Standing {
        let lets = PersonList.lets(entries)
        let ever = Set(Walk(from: [open.key], lets).order)
        var now = ever
        for entry in entries {
            switch entry {
            case .leave(let leave): now.remove(leave.by)
            case .remove(let removal): now.subtract(PersonList.effect(of: removal, lets).order) // its signer was ever in, or `joined` had left it out
            case .open, .add: break
            }
        }
        return Standing(ever: ever, now: now, finished: Count(entries).reached)
    }

    /// Every device with those it let in, in the order the entries stand.
    static func lets(_ entries: [PersonEntry]) -> [PersonKey: [PersonEntry.Add]] {
        var lets = [PersonKey: [PersonEntry.Add]]()
        for case .add(let add) in entries { lets[add.by, default: []].append(add) }
        return lets
    }

    /// The way down from some devices to all that came in by them, nearest first, without what stands behind the keys of `stop`.
    struct Walk {
        private(set) var order: [PersonKey]
        /// The `add` that reached a device; none for those the walk began with.
        private(set) var way = [PersonKey: PersonEntry.Add]()
        private var found: Set<PersonKey>

        init(from start: [PersonKey], _ lets: [PersonKey: [PersonEntry.Add]], stop: Set<PersonKey> = []) {
            order = start
            found = Set(start)
            var at = 0
            while at < order.count {
                for add in lets[order[at]] ?? [] {
                    if stop.contains(add.key) || found.contains(add.key) { continue }
                    found.insert(add.key)
                    order.append(add.key)
                    way[add.key] = add
                }
                at += 1
            }
        }

        func contains(_ key: PersonKey) -> Bool { found.contains(key) }
    }

    /// Everyone with a chain of `add` from the first device.
    private var reached: Walk { Walk(from: [open.key], PersonList.lets(entries)) }

    /// Everyone `removal` takes out, whoever is in or out already.
    static func effect(of removal: PersonEntry.Remove, _ lets: [PersonKey: [PersonEntry.Add]]) -> Walk {
        Walk(from: removal.out, lets, stop: Set(removal.stay + [removal.by]))
    }

    /// `open`, then the `add` of every step down to one device.
    struct Chain: Equatable {
        let open: PersonEntry.Open
        let adds: [PersonEntry.Add]
        var count: Int { 1 + adds.count }
        var entries: [PersonEntry] { [.open(open)] + adds.map(PersonEntry.add) }
    }

    /// From the first device down to `key`, the shortest way; nil: never in.
    func chain(to key: PersonKey) -> Chain? {
        let walk = reached
        guard walk.contains(key) else { return nil }
        var adds = [PersonEntry.Add]()
        var step = walk.way[key]
        while let add = step {
            adds.append(add)
            step = walk.way[add.by]
        }
        return Chain(open: open, adds: adds.reversed())
    }

    // MARK: the limits

    /// Counts what a list holds against its limits, entry by entry.
    private struct Count {
        private(set) var adds = 0
        private(set) var removals = 0
        private var signed = [PersonKey: Int]()
        private var most = 0

        init(_ entries: [PersonEntry]) { for entry in entries { count(entry) } }

        mutating func count(_ entry: PersonEntry) {
            switch entry {
            case .add: adds += 1
            case .remove(let removal):
                removals += 1
                let own = by(removal.by) + 1
                signed[removal.by] = own
                most = max(most, own)
            case .open, .leave: break
            }
        }

        func by(_ key: PersonKey) -> Int { signed[key] ?? 0 }

        var reached: Finish? {
            if adds >= PersonEntry.maxAdds { return .devices }
            return most >= PersonList.maxRemovals || removals >= PersonList.maxRemovalsInAll ? .removals : nil
        }
    }

    /// How many more devices may be let in before this My ID is finished; the one that would finish it is not counted.
    var room: Int {
        let count = Count(entries)
        return count.reached == nil ? PersonEntry.maxAdds - 1 - count.adds : 0
    }

    /// Whether `me` may sign one more removal without finishing this My ID with it: then the others would go on trusting the one it removes.
    func mayRemove(_ me: PersonKey) -> Bool {
        let count = Count(entries)
        return count.reached == nil && count.by(me) < PersonList.maxRemovals - 1 && count.removals < PersonList.maxRemovalsInAll - 1
    }

    // MARK: joining two lists

    /// Not another person's entry, a second `open`, or an `add` that lets the first device in again (it could make a ring).
    private func belongs(_ entry: PersonEntry) -> Bool {
        guard entry.root == open.root else { return false }
        switch entry {
        case .open: return false
        case .add(let add): return add.key != open.key
        case .remove, .leave: return true
        }
    }

    /// This list with everything of `given` that belongs to it. Left out as well: what was signed by a device that was never in. It looks at
    /// no signature: whoever keeps what comes out has checked it. It is the same list when there is nothing new, and when it is finished.
    func joined(_ given: [PersonEntry]) -> PersonList {
        var all = self
        all.entries += places(in: given).map { given[$0] }
        return all
    }

    /// Where in `given` that stands which `joined` takes, in the order it comes into the list. Of two with one id the first one counts, and
    /// their signatures may differ: so whoever strikes a wrong one out goes by its place.
    func places(in given: [PersonEntry]) -> [Int] {
        var count = Count(entries)
        if count.reached != nil { return [] }
        var known = Set(entries.map(\.id))
        let news = given.indices.filter { belongs(given[$0]) && known.insert(given[$0].id).inserted }
        let ever = Walk(from: [open.key], PersonList.lets(entries + news.map { given[$0] }))
        var adds = [PersonKey: [Int]]()
        var others = [Int]()
        for place in news {
            switch given[place] {
            case .open: break
            case .add(let add): adds[add.by, default: []].append(place)
            case .remove(let removal): if ever.contains(removal.by) { others.append(place) }
            case .leave(let leave): if ever.contains(leave.by) { others.append(place) }
            }
        }
        // Nearest first, so that a list cut off at a limit is closed as well.
        var places = [Int]()
        for place in ever.order.flatMap({ adds[$0] ?? [] }) + others {
            places.append(place)
            count.count(given[place])
            if count.reached != nil { break }
        }
        return places
    }
}
