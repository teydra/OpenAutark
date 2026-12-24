// What stands beside the signed list (My ID), as the desktop's runtime/person/notes.ts: how the person's devices are called, which agent
// pressed, who has not heard of a removal yet, whether the server said yes to the number. None of it is signed and none of it decides
// anything: a file that is gone or unreadable costs names until the devices are heard again.
// It never grows past what is read again: then the agents' names go first, then when a device was heard, the longest ago before the others,
// then names of devices, those that somebody else gave them first. The number and who knows of a removal stay; where they alone are too much,
// the old file does.
// The desktop's `company` and `asking` are missing: this app has one owner for the person's key, not a window for each company.
// Owns: that file, and what of a stranger's words fits into it. Never: a key, a number, a decision about who is in.
import Foundation

final class PersonNotes {
    enum Kind: String { case pc, phone }

    /// How a device calls itself, or how another one calls it.
    struct Card: Equatable {
        let name: String
        let kind: Kind
        /// The device said it itself; another one's word never replaces that.
        var own = false

        init(name: String, kind: Kind, own: Bool = false) {
            self.name = name
            self.kind = kind
            self.own = own
        }

        /// As another device wrote it.
        init?(_ value: Any?) {
            guard let value = value as? JSONObject, let name = PersonNotes.plain(value["name"]), let kind = Kind(rawValue: value["kind"] as? String ?? "") else { return nil }
            self.init(name: name, kind: kind)
        }

        /// What the other devices get to see.
        var json: JSONObject { ["name": name, "kind": kind.rawValue] }
    }

    /// Numbers in a row that belonged to somebody else, and when the last one did.
    struct Taken: Equatable {
        let count: Int
        let at: Int64
    }

    struct Kept: Equatable {
        /// The root whose number the server said yes to, twice.
        var number: PersonKey?
        var taken: Taken?
        var cards = [PersonKey: Card]()
        /// By entry (PersonEntry.mark): the agent that did it.
        var agents = [String: String]()
        var heard = [PersonKey: Int64]()
        /// By removal (or leaving) signed on this device: the devices that know of it.
        var knows = [String: [PersonKey]]()
        /// Devices that are out and have said that they heard it.
        var told = [PersonKey: Int64]()
    }

    static let file = "my-id.notes"
    private static let maxText = 60, maxRows = 512, maxBytes = 512 * 1024

    private let files: PersonFiles

    init(_ files: PersonFiles) { self.files = files }

    func read() -> Kept { (try? now()) ?? Kept() }

    /// Changes it whole or not at all. True: something is different now.
    @discardableResult
    func change(_ work: (inout Kept) -> Void) -> Bool {
        guard var kept = try? now() else { return false } // it cannot be read right now: writing would drop all the rest
        let before = kept
        work(&kept)
        if kept == before { return false }
        guard let bytes = PersonNotes.fitting(&kept), kept != before else { return false }
        do { try files.write(PersonNotes.file, bytes) } catch { return false } // names come again with the next word of that device
        return true
    }

    /// A name as another device wrote it: one short line of plain text, or nothing.
    static func plain(_ value: Any?) -> String? {
        guard let text = value as? String else { return nil }
        var line = [Unicode.Scalar]()
        var units = 0, blank = false
        for scalar in text.unicodeScalars {
            units += scalar.value > 0xffff ? 2 : 1
            if units > 400 { break }
            if isBlank(scalar) { blank = true; continue }
            if blank, !line.isEmpty { line.append(" ") }
            blank = false
            line.append(scalar)
        }
        var short = Array(line.prefix(maxText))
        if short.last == " " { short.removeLast() }
        var all = String.UnicodeScalarView()
        all.append(contentsOf: short)
        return all.isEmpty ? nil : String(all)
    }

    private static func isBlank(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .control, .format, .surrogate, .privateUse, .unassigned, .spaceSeparator, .lineSeparator, .paragraphSeparator: return true
        default: return false
        }
    }

    // MARK: the file

    /// What the file holds; empty when there is none or it is unreadable. Throws while the disk cannot be read.
    private func now() throws -> Kept {
        guard let bytes = try files.read(PersonNotes.file), bytes.count <= PersonNotes.maxBytes,
              let all = try? Json.object(Crypto.string(bytes)), Json.num(all, "v", 0) == 1 else { return Kept() }
        var kept = Kept()
        kept.number = PersonKey(all["number"])
        if let taken = all["taken"] as? JSONObject, let at = PersonNotes.time(taken["at"]) { kept.taken = Taken(count: Json.num(taken, "count", 0), at: at) }
        kept.cards = PersonNotes.rows(all["cards"], { PersonKey($0) }) { row -> Card? in
            guard var card = Card(row) else { return nil }
            card.own = (row as? JSONObject)?["own"] as? Bool == true
            return card
        }
        kept.agents = PersonNotes.rows(all["agents"], PersonNotes.mark) { PersonNotes.plain($0) }
        kept.heard = PersonNotes.rows(all["heard"], { PersonKey($0) }) { PersonNotes.time($0) }
        kept.told = PersonNotes.rows(all["told"], { PersonKey($0) }) { PersonNotes.time($0) }
        kept.knows = PersonNotes.rows(all["knows"], PersonNotes.mark) { row -> [PersonKey]? in
            (row as? [Any])?.prefix(PersonNotes.maxRows).compactMap { PersonKey($0) }
        }
        return kept
    }

    private static func time(_ value: Any?) -> Int64? { (value as? Double).flatMap { abs($0) < 9e15 ? Int64($0) : nil } }
    private static func mark(_ value: String) -> String? { value.utf16.count <= 100 ? value : nil }

    private static func rows<Key: Hashable, Row>(_ value: Any?, _ key: (String) -> Key?, _ read: (Any?) -> Row?) -> [Key: Row] {
        guard let value = value as? JSONObject else { return [:] }
        var out = [Key: Row]()
        for name in Json.sortedKeys(Array(value.keys)).prefix(maxRows) {
            if let key = key(name), let row = read(value[name]) { out[key] = row }
        }
        return out
    }

    /// As it is written: within `maxBytes`, with what had to go for that taken out of `kept`; nil: it does not fit even so.
    private static func fitting(_ kept: inout Kept) -> Bytes? {
        var bytes = written(kept)
        var over = bytes.count - maxBytes
        func goes(_ name: String, _ row: Any) { over -= Json.write([name: row] as JSONObject).utf8.count - 2 }
        func measure() {
            bytes = written(kept)
            over = bytes.count - maxBytes
        }
        if over > 0 {
            for (mark, agent) in kept.agents.sorted(by: { $0.key < $1.key }) where over > 0 {
                goes(mark, agent)
                kept.agents[mark] = nil
            }
            measure()
        }
        if over > 0 {
            for (key, at) in kept.heard.sorted(by: { ($0.value, $0.key.text) < ($1.value, $1.key.text) }) where over > 0 {
                goes(key.text, at)
                kept.heard[key] = nil
            }
            measure()
        }
        if over > 0 {
            for (key, card) in kept.cards.sorted(by: { ($0.value.own ? 1 : 0, $0.key.text) < ($1.value.own ? 1 : 0, $1.key.text) }) where over > 0 {
                goes(key.text, card.json)
                kept.cards[key] = nil
            }
            measure()
        }
        return over > 0 ? nil : bytes
    }

    private static func written(_ kept: Kept) -> Bytes {
        func rows<Row>(_ all: [PersonKey: Row], _ write: (Row) -> Any) -> JSONObject {
            var out = JSONObject()
            for (key, row) in all { out[key.text] = write(row) }
            return out
        }
        var all: JSONObject = ["v": 1]
        all["agents"] = kept.agents as JSONObject
        all["heard"] = rows(kept.heard) { $0 }
        all["told"] = rows(kept.told) { $0 }
        all["cards"] = rows(kept.cards) { card -> Any in
            var row = card.json
            if card.own { row["own"] = true }
            return row
        }
        var knows = JSONObject()
        for (mark, keys) in kept.knows { knows[mark] = keys.map(\.text) }
        all["knows"] = knows
        if let number = kept.number { all["number"] = number.text }
        if let taken = kept.taken {
            let row: JSONObject = ["count": taken.count, "at": taken.at]
            all["taken"] = row
        }
        return Crypto.utf8(Json.write(all))
    }
}
