// What a device takes from another one, what it says to one that is out, and what the person is asked before a removal (My ID), with
// the same answers as the desktop's apps/desktop/src/shared/person/taking.ts (vectors: Tests/CoreTests/PersonVectors.swift). The rule
// itself is PersonList.
// - Entries are taken only from a device that is in by the taker's own list, and only while the taker is in itself. A device that took
//   them from anybody would let everyone who was kicked out throw out the rest.
// - A device that is out hears one thing: the removal that put it out, with the way from the first device to its signer, so it can check
//   that this was one of its own. Who says so must be in by its own list, or let in by one that is, as that way shows: a phone that came
//   while this device was off may say it, a device this one removed and all that came by it may not.
// - So a thief who is faster stays listed on the devices he reached first, until Remove is pressed there as well. There is no rule
//   against it on purpose.
// - Looking at a signature is what costs here, and whoever sends may be a phone that was stolen and is still listed. So each of these first
//   decides as if every signature held, and looks only at those that would then count: what comes out is the same. With the eleventh wrong
//   one in a list the looking ends. A device holds only what it checked itself, so an honest one never sends a single wrong one. In which
//   order they are looked at is part of the rule: every device does it the same.
// Owns: these decisions. Never: who is on the other end (the connection proves the key), signing, storage.
import Foundation

extension PersonList {
    /// The longest list a device can hold: one `open`, a `leave` for every device. More is refused before anything is checked.
    static let maxEntries = 1 + PersonEntry.maxAdds + maxRemovalsInAll + PersonEntry.maxDevices
    /// So many entries of one list may turn out wrong; with the next one the looking ends.
    static let maxWrong = 10

    private var ids: Set<String> { Set(entries.map(\.id)) }

    // MARK: taking a list

    /// The well-formed entries of `given` without those in `known`; no signature is looked at. `newer`: one has a kind this version does not know.
    private static func read(_ given: [Any], known: Set<String> = []) -> (entries: [PersonEntry], refused: Int, newer: Bool) {
        var entries = [PersonEntry]()
        var refused = 0
        var newer = false
        for value in given {
            if let entry = PersonEntry(shape: value) {
                if !known.contains(entry.id) { entries.append(entry) }
                continue
            }
            refused += 1
            if let kind = (value as? JSONObject)?["t"] as? String, PersonEntry.kinds[kind] == nil { newer = true }
        }
        return (entries, refused, newer)
    }

    /// This list with everything of `given` that belongs to it and holds. Only what `joined` would take is looked at, in the order it puts
    /// them: so an entry is looked at only when every step down to its signer is known or was found right. A wrong one is struck out and
    /// `joined` is asked again at once: that entry, not its id, for a wrong copy may stand before the right one. `wrong`: how many there were,
    /// with those from `before`. `stopped`: more than maxWrong, and then only what was found right by then is in it. If that were forgotten,
    /// the same list would cost the same again and again.
    private func settled(_ given: [PersonEntry], _ library: PersonKey.Library, before: Int = 0) -> (list: PersonList, wrong: Int, stopped: Bool) {
        var left = given.map { (entry: $0, right: false) }
        var wrong = before
        while wrong <= PersonList.maxWrong {
            var bad: Int?
            for place in places(in: left.map { $0.entry }) where !left[place].right {
                guard left[place].entry.signaturesOk(library) else { bad = place; break }
                left[place].right = true
            }
            guard let strike = bad else { return (joined(left.map { $0.entry }), wrong, false) }
            left.remove(at: strike)
            wrong += 1
        }
        return (joined(left.filter { $0.right }.map { $0.entry }), wrong, true)
    }

    /// The list another device sent, as Json reads it; nil when it is none or longer than any list can be.
    private static func given(_ value: Any?) -> [Any]? {
        guard let list = value as? [Any], list.count <= maxEntries else { return nil }
        return list
    }

    /// `list` is the list from now on. `refused`: how many were not well-formed, or looked at and wrong. `stopped`: too many were wrong. What is
    /// in `list` holds then too, but nothing more is to be taken from that device now.
    struct Taken {
        let list: PersonList
        let refused: Int
        let newer: Bool
        let stopped: Bool
    }

    /// What device `me` makes of the list `given` by device `from`; nil: it takes nothing from that one.
    func take(_ given: Any?, me: PersonKey, from: PersonKey, library: PersonKey.Library = PersonKey.library) -> Taken? {
        guard let given = PersonList.given(given), standing.together(me, from) else { return nil }
        let read = PersonList.read(given, known: ids)
        let news = settled(read.entries, library)
        return Taken(list: news.list, refused: read.refused + news.wrong, newer: read.newer, stopped: news.stopped)
    }

    /// The first list of device `me`, given by `by`, the device that let it in: of the person `root`, whole, not finished, and both of them
    /// in. Else nil, and the device joins nobody.
    static func first(_ given: Any?, root: PersonKey, me: PersonKey, by: PersonKey, library: PersonKey.Library = PersonKey.library) -> PersonList? {
        guard let given = PersonList.given(given) else { return nil }
        let entries = read(given).entries
        var begun: PersonList?
        var wrong = 0
        for entry in entries {
            guard case .open(let open) = entry, open.root == root else { continue }
            guard entry.signaturesOk(library) else {
                wrong += 1
                if wrong > maxWrong { return nil }
                continue
            }
            if begun != nil { return nil } // two beginnings
            begun = PersonList(open)
        }
        guard let whole = begun?.settled(entries, library, before: wrong), !whole.stopped, whole.list.standing.together(me, by),
              lets(whole.list.entries)[by]?.contains(where: { $0.key == me }) == true else { return nil }
        return whole.list
    }

    // MARK: joining a person

    /// Why a device does not join: one of the two is out, or this My ID is finished.
    enum NoJoin: String, Error { case removed, finished }

    /// The list of device `me` once `first` has read what `by` gave it. `held`: what this device still has of the same person from before; it
    /// belongs to its list again. `told`: what other devices answered when it asked for removals, each a list of entries. Those only decide
    /// whether it joins and are not kept: anybody may answer, so a device that was kicked out can spoil a join this way, no more. An answer
    /// with too many wrong ones counts as none.
    func joinList(me: PersonKey, by: PersonKey, held: PersonList? = nil, told: [Any] = [], library: PersonKey.Library = PersonKey.library) -> Result<PersonList, NoJoin> {
        let all = held?.joined(entries) ?? self
        let standing = all.standing
        if standing.finished != nil { return .failure(.finished) }
        if !standing.together(me, by) { return .failure(.removed) }
        let known = all.ids
        for answer in told {
            guard let given = PersonList.given(answer) else { continue }
            let entries = PersonList.read(given, known: known).entries
            if all.joined(entries).standing.together(me, by) { continue } // it would not spoil it even if every signature in it held
            let after = all.settled(entries, library)
            if !after.stopped, !after.list.standing.together(me, by) { return .failure(.removed) }
        }
        return .success(all)
    }

    /// Why a device that still holds this list of a person cannot join through `by`, as far as it knows by itself; nil: nothing speaks
    /// against it. Asked before the new key gives its word, or `by` would let in a key that nobody will ever use.
    func cannotJoin(by: PersonKey) -> NoJoin? {
        let standing = self.standing
        if standing.finished != nil { return .finished }
        return standing.ever.contains(by) && !standing.now.contains(by) ? .removed : nil
    }

    // MARK: a device that is out

    /// `chain`: `open`, then every `add` down to the signer of `removal`.
    struct Notice: Equatable {
        let chain: Chain
        let removal: PersonEntry.Remove
        var json: JSONObject { ["chain": chain.entries.map(\.json), "removal": PersonEntry.remove(removal).json] }
    }

    /// What the device `key` is told when it is out; nil: it is not, it went itself, or nobody here ever knew it.
    func notice(for key: PersonKey) -> Notice? {
        let standing = self.standing
        guard standing.ever.contains(key) else { return nil } // and no removal reaches one that is in
        let lets = PersonList.lets(entries)
        let all = entries.compactMap { entry -> PersonEntry.Remove? in
            guard case .remove(let removal) = entry, PersonList.effect(of: removal, lets).contains(key) else { return nil }
            return removal
        }
        // The one that explains most: by a device that is still there, and one that names this key.
        let there = all.filter { standing.now.contains($0.by) }
        guard let removal = there.first(where: { $0.out.contains(key) }) ?? there.first ?? all.first, let chain = self.chain(to: removal.by) else { return nil }
        return Notice(chain: chain, removal: removal)
    }

    enum Given: Equatable { case list([PersonEntry]), notice(Notice) }

    /// What device `me` gives the device `to` when they meet: its whole list when both are in, the notice when `to` is out, and when it left
    /// itself, that word and nothing else: nobody would ever hear of it otherwise. nil: nothing, because `me` was put out, its list is
    /// finished, or it does not know `to`.
    func give(me: PersonKey, to: PersonKey) -> Given? {
        let standing = self.standing
        if standing.finished != nil || me == to { return nil }
        guard standing.now.contains(me) else {
            let left = entries.filter { entry in
                guard case .leave(let leave) = entry else { return false }
                return leave.by == me
            }
            return standing.now.contains(to) && !left.isEmpty ? .list(left) : nil
        }
        if standing.now.contains(to) { return .list(entries) }
        return notice(for: to).map(Given.notice)
    }

    /// The list of device `me` after `from` told it that it is out; nil: that does not hold, and nothing changes. Everything in the notice has to
    /// be right, and the first wrong one ends it. The way to `from` is looked at first, from the top: a stranger has to make up a step of it.
    /// The chain may be longer than `cannotLetIn` allows: a thief's devices do not ask that.
    func hear(_ notice: Any?, me: PersonKey, from: PersonKey, library: PersonKey.Library = PersonKey.library) -> PersonList? {
        guard let notice = notice as? JSONObject, let chain = notice["chain"] as? [Any], chain.count <= PersonEntry.maxDevices,
              let said = PersonEntry(shape: notice["removal"]), case .remove(let removal) = said else { return nil }
        let read = PersonList.read(chain, known: ids)
        guard read.refused == 0, read.entries.allSatisfy({ if case .add = $0 { return true } else { return false } }) else { return nil } // another `open` is another person
        let wider = joined(read.entries)
        guard wider.standing.together(me, from), let steps = wider.chain(to: from)?.entries else { return nil }
        let next = wider.joined([said])
        guard next.entries.count > wider.entries.count, PersonList.effect(of: removal, PersonList.lets(next.entries)).contains(me) else { return nil }
        var rest = read.entries
        var way = [PersonEntry]()
        for step in steps {
            guard let place = rest.firstIndex(of: step) else { continue } // this device has it already
            way.append(rest.remove(at: place))
        }
        return (way + [said] + rest).allSatisfy { $0.signaturesOk(library) } ? next : nil
    }

    // MARK: a device that this one never heard of

    /// The list of device `me` after `from`, which stands nowhere in it, showed the steps from the first device down to itself; nil: they do not
    /// hold, or lead to nobody new. Without this a device that came in while this one was off, by one that is gone since, would stay a stranger
    /// here for good. Only `add`s are taken, and only those on its own way: so it can put nobody out. Whether `from` is in by the result is
    /// for `give` to say, and only then is the result kept: a device that is out would otherwise fill the list with keys it lets in.
    func meet(_ way: Any?, me: PersonKey, from: PersonKey, library: PersonKey.Library = PersonKey.library) -> PersonList? {
        guard let way = way as? [Any], way.count <= PersonProof.maxLinks else { return nil }
        let standing = self.standing
        if standing.finished != nil || !standing.now.contains(me) || standing.ever.contains(from) { return nil }
        let read = PersonList.read(way, known: ids)
        guard read.refused == 0, read.entries.allSatisfy({ if case .add = $0 { return true } else { return false } }) else { return nil } // another `open` is another person
        var rest = read.entries
        var steps = [PersonEntry]()
        for step in joined(read.entries).chain(to: from)?.entries ?? [] {
            guard let place = rest.firstIndex(of: step) else { continue } // this device has it already
            steps.append(rest.remove(at: place))
        }
        return !steps.isEmpty && steps.allSatisfy { $0.signaturesOk(library) } ? joined(steps) : nil
    }

    // MARK: what the person presses

    /// Why device `me` cannot let a key in. `known`: a key comes in once and never again, so the device makes a new one. `full`: it would finish
    /// this My ID. `deep`: the chain would be longer than the meeting server takes, so another device has to let it in.
    enum NoRoom: String { case out, known, full, deep }

    /// Whether `me` may sign an `add` for `key`; nil: yes.
    func cannotLetIn(_ key: PersonKey, me: PersonKey) -> NoRoom? {
        let standing = self.standing
        if standing.finished != nil || !standing.now.contains(me) { return .out }
        if key == open.root || standing.ever.contains(key) { return .known }
        if room < 1 { return .full }
        return (chain(to: me)?.count ?? 0) >= PersonProof.maxLinks ? .deep : nil
    }

    /// A device that a removal would take along, and which device let it in.
    struct Falls: Equatable { let key, by: PersonKey }

    /// For the question before device `me` removes `target`: what that one had let in, and what those let in, as far as it is in.
    func fallsWith(_ target: PersonKey, me: PersonKey) -> [Falls] {
        let now = standing.now
        let gone = Walk(from: [target], PersonList.lets(entries), stop: [me])
        return gone.order.filter { now.contains($0) }.compactMap { key in gone.way[key].map { Falls(key: key, by: $0.by) } }
    }

    /// `full`: this removal would finish this My ID, so no other device would ever hear of it. Another device may still sign it, or the
    /// person begins a new My ID.
    enum Removal: Equatable { case sign(out: [PersonKey], stay: [PersonKey]), full }

    /// What `me` signs to remove `target` while the devices in `mine` stay: whoever was asked about and not ticked is out. nil: `me` may not, one of
    /// the keys is none of this list, or there is nothing left to remove.
    func removal(of target: PersonKey, me: PersonKey, mine: [PersonKey]) -> Removal? {
        let standing = self.standing
        guard standing.finished == nil, standing.now.contains(me), target != me, standing.ever.contains(target) else { return nil }
        guard mine.allSatisfy({ standing.ever.contains($0) && $0 != me && $0 != target }) else { return nil }
        let falls = fallsWith(target, me: me)
        if falls.isEmpty, !standing.now.contains(target), isNamedOut(target) { return nil }
        if !mayRemove(me) { return .full }
        let stay = Set(mine)
        return .sign(out: ([target] + falls.map(\.key).filter { !stay.contains($0) }).sorted(), stay: stay.sorted())
    }

    /// Whether a removal names it, not only one that it would fall with.
    func isNamedOut(_ key: PersonKey) -> Bool {
        entries.contains { entry in
            guard case .remove(let removal) = entry else { return false }
            return removal.out.contains(key)
        }
    }
}
