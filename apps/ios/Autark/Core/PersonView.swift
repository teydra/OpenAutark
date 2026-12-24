// My ID as the page sees it, as the desktop's runtime/person/view.ts: the signed list with the names that stand beside it, in the shape of the
// desktop's shared/model/my-id.ts, field for field. A device whose name was never heard has none; the page says "PC" or "Phone" for it.
// What a phone answers differently: it never begins by itself, so without a record it always asks; no other window speaks for its key; and
// while the key opens, the row of this phone carries its key already, because the page leaves out a row without one.
// Owns: the answer to myId.get (without what joining adds) and to myId.falls. Never: a decision, a change, a file.
import Foundation

struct PersonView {
    /// Why the key does not speak.
    enum Silent: String { case sealed, copied }

    private static let most = 20

    let look: PersonLook
    let kept: PersonNotes.Kept
    /// This phone's own.
    let card: PersonNotes.Card
    /// Companies on this phone.
    var companies = 0
    var silent: Silent?
    /// Its key was looked at once since the start. Until then nobody knows whether it opens.
    var opened = false
    var waits: PersonNumbering.Why?
    var online: (PersonKey) -> Bool = { _ in false }

    /// The answer to myId.get.
    var myId: JSONObject {
        let waiting = (waits ?? .soon).rawValue
        guard let word = word else { // its key opens in this moment
            let here = look.me.map { [mine($0)] } ?? []
            return ["is": "in", "waits": waiting, "devices": here, "news": [JSONObject](), "companies": companies]
        }
        var answer: JSONObject = ["is": word, "companies": companies, "devices": [JSONObject](), "news": [JSONObject]()]
        guard let list = look.list, let me = look.me, let root = look.root else { return answer }
        switch word {
        case "in":
            answer["devices"] = devices(list, me)
            if kept.number == root { answer["number"] = PersonNumber.digits(PersonNumber.long(root)) } else { answer["waits"] = waiting } // the server said yes to it, twice
        case "out":
            if let by = list.notice(for: me)?.removal.by, let name = kept.cards[by]?.name { answer["outBy"] = name }
        case "left", "finished": break
        default: return answer
        }
        answer["news"] = news(list, me)
        return answer
    }

    /// What else goes when `key` is removed: the rows of the answer to myId.falls.
    func falls(_ key: PersonKey) -> [JSONObject] {
        guard let list = look.list, let me = look.me else { return [] }
        return list.fallsWith(key, me: me).map { fall in
            var row = named(fall.key)
            if let by = kept.cards[fall.by]?.name { row["by"] = by }
            let added = list.entries.first { entry in
                if case .add(let add) = entry { return add.key == fall.key && add.by == fall.by }
                return false
            }
            if let day = added.flatMap({ look.days[$0.id] }), !day.before { row["seen"] = day.seen }
            return row
        }
    }

    /// nil: in a moment.
    private var word: String? {
        if look.is == .lost || look.is == .damaged { return "lost" }
        if let silent = silent { return silent.rawValue }
        if look.is == .in, !opened { return nil }
        return look.is == .none ? "ask" : look.is.rawValue
    }

    // MARK: the devices

    private func devices(_ list: PersonList, _ me: PersonKey) -> [JSONObject] {
        let standing = list.standing
        var removals = [Set<PersonKey>]()
        var gone = [JSONObject]()
        for entry in list.entries {
            switch entry {
            case .remove(let removal):
                if removal.by == me { removals.append(Set(kept.knows[entry.mark] ?? [])) }
            case .leave(let leave):
                // One that left and was removed as well is gone from the list for good.
                guard standing.ever.contains(leave.by), !standing.now.contains(leave.by), !list.isNamedOut(leave.by) else { continue }
                var row = named(leave.by)
                row["left"] = (look.days[entry.id]?.seen ?? 0) as Int64
                gone.append(row)
            case .open, .add: continue
            }
        }
        let others = list.order.filter { $0 != me && standing.now.contains($0) }.map { key -> JSONObject in
            var row = named(key)
            if online(key) { row["online"] = true }
            if let heard = kept.heard[key] { row["lastSeen"] = heard }
            if removals.contains(where: { !$0.contains(key) }) { row["behind"] = true }
            return row
        }
        return [mine(me)] + others + gone
    }

    private func mine(_ key: PersonKey) -> JSONObject { ["key": key.text, "name": card.name, "kind": card.kind.rawValue, "here": true] }

    private func named(_ key: PersonKey) -> JSONObject {
        var row = kept.cards[key]?.json ?? [:]
        row["key"] = key.text
        return row
    }

    // MARK: what happened

    /// What happened to the list since this phone is in it, the newest first; those of one moment stay in the list's order.
    private func news(_ list: PersonList, _ me: PersonKey) -> [JSONObject] {
        var rows = [(at: Int64, row: JSONObject)]()
        for entry in list.entries {
            guard let day = look.days[entry.id], !day.before else { continue }
            let what: String, by: PersonKey?, devices: [PersonKey]
            switch entry {
            case .open: continue
            case .add(let add):
                if add.key == me { continue }
                (what, by, devices) = ("added", add.by, [add.key])
            case .remove(let removal): (what, by, devices) = ("removed", removal.by, removal.out)
            case .leave(let leave): (what, by, devices) = ("left", nil, [leave.by])
            }
            for (place, key) in devices.enumerated() {
                var row: JSONObject = ["id": entry.mark + (place == 0 ? "" : String(place)), "at": day.seen, "what": what, "device": name(key, me) ?? ""]
                if let by = by.flatMap({ name($0, me) }) { row["by"] = by }
                if let agent = kept.agents[entry.mark] { row["agent"] = agent }
                rows.append((day.seen, row))
            }
        }
        let sorted = rows.enumerated().sorted { a, b in a.element.at == b.element.at ? a.offset < b.offset : a.element.at > b.element.at }
        return sorted.prefix(PersonView.most).map(\.element.row)
    }

    private func name(_ key: PersonKey, _ me: PersonKey) -> String? { key == me ? card.name : kept.cards[key]?.name }
}
