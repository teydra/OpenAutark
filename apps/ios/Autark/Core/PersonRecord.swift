// What this phone keeps of one person's My ID, as the desktop's runtime/person/record.ts does: the key it is in with and the key it is about
// to join with, by their public halves (the private ones lie in the vault), and every entry of every My ID it was ever in, each with the
// day this phone first saw it. Whoever holds this key is this device to all others, so a record must never look emptier than it was:
// - Each look reads the whole file anew. Only a file that is byte for byte the one of the last look gets the same answer without work.
// - One change is one file, on the disk before anyone hears of it (PersonFiles). It is read once before it is written, so nothing gets
//   there that the next look would call damaged.
// - The marker says that there was a record. The marker without the record is `lost`, never `none`. Both go with the app when it is
//   deleted; so after that this phone starts anew, whatever the keychain still holds.
// - A file that is damaged, or was written by a newer version, is left as it is. Nothing is mended by itself.
// Owns: that file and its marker. Never: a private key, who may be in (PersonList), a key in a log.
import Foundation

final class PersonRecord {
    /// `now`: the key this device is in with. `next`: made for a join that is not through; with `root`, `by` and `join` once it was shown to `by`.
    enum Role: String { case now, next }

    struct Row: Equatable {
        let key: PersonKey
        var root: PersonKey?
        var by: PersonKey?
        var join: String?
    }

    /// `seen`: when this device first saw an entry, by its own clock. `before`: it was there when this device came in.
    struct Seen: Equatable {
        let seen: Int64
        let before: Bool
    }

    /// `days` by the id of an entry.
    struct Kept {
        var list: PersonList
        var days: [String: Seen]
    }

    /// `lists`: by R, the entries of each My ID this device was ever in.
    struct Snapshot {
        var now: Row?
        var next: Row?
        var lists = [PersonKey: Kept]()

        /// Adds what of `list` is not kept yet. An entry that is kept stays as it is, with its day.
        mutating func keep(_ list: PersonList, _ seen: (PersonEntry) -> Seen) {
            let root = list.open.root
            var days = lists[root]?.days ?? [:]
            let news = list.entries.filter { days[$0.id] == nil }
            for entry in news { days[entry.id] = seen(entry) }
            lists[root] = Kept(list: PersonList.restored((lists[root]?.list.entries ?? []) + news) ?? list, days: days)
        }
    }

    /// `lost`: there was a record and it is gone. `newer`: a later version of Autark wrote it.
    enum Unusable: String {
        case lost, damaged, newer

        var says: String {
            switch self {
            case .lost: return "The list of your devices is gone from this phone."
            case .damaged: return "The list of your devices on this phone is damaged."
            case .newer: return "A newer version of Autark wrote the list of your devices. Update Autark on this phone."
            }
        }
    }

    /// A record that cannot be used, with why; the person decides what happens then (PersonSpeaker.startOver).
    struct Unfit: Error, LocalizedError, Equatable {
        let why: Unusable
        var errorDescription: String? { why.says }
    }

    enum Looked {
        case none
        case unusable(Unusable)
        case here(Snapshot)
    }

    private static let version = 1
    private static let file = "my-id.json"
    private static let marker = "my-id.made"

    private let files: PersonFiles
    private let lock = NSRecursiveLock()
    private var last: (bytes: Bytes, looked: Looked)?
    /// Entries whose signatures held, by their text: a look must not check hundreds of them again each time.
    private var good = [String: PersonEntry]()

    init(_ files: PersonFiles) { self.files = files }

    /// `body` with nobody else at this record: what it read is still so when it writes.
    func alone<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    /// What is there now. Throws, saying nothing about the record, when it cannot be read at the moment.
    func look() throws -> Looked { try alone { try read().looked } }

    /// One change, whole or not at all; begins the record when there was none. Throws `Unfit` when it cannot be used.
    func change<T>(_ work: (inout Snapshot) throws -> T) throws -> T {
        try alone {
            let (bytes, looked) = try read()
            var snapshot = Snapshot()
            switch looked {
            case .none: break
            case .unusable(let why): throw Unfit(why: why)
            case .here(let held): snapshot = held
            }
            let result = try work(&snapshot)
            let next = PersonRecord.written(snapshot)
            if next == bytes || (bytes == nil && snapshot.now == nil && snapshot.next == nil) { return result }
            let again = understood(next)
            guard case .here = again else { throw AutarkError("The list of your devices could not be changed.") }
            try files.write(PersonRecord.file, next)
            last = (next, again)
            mark()
            return result
        }
    }

    /// Puts a lost or damaged record aside, whole, so that a new one can begin. Only on the person's word.
    func putAside(_ name: String) throws {
        try alone {
            // The record first: a stop in between leaves the marker, so the record is `lost`, and the person is asked again.
            if try files.read(PersonRecord.file) != nil { try files.move(PersonRecord.file, to: "\(PersonRecord.file).\(name)") }
            last = nil
            try files.remove(PersonRecord.marker)
        }
    }

    // MARK: reading

    private func read() throws -> (bytes: Bytes?, looked: Looked) {
        guard let bytes = try files.read(PersonRecord.file), !bytes.isEmpty else {
            return (nil, try files.read(PersonRecord.marker) == nil ? .none : .unusable(.lost))
        }
        if let last = last, last.bytes == bytes { return (bytes, last.looked) }
        let looked = understood(bytes)
        last = (bytes, looked)
        return (bytes, looked)
    }

    private func understood(_ bytes: Bytes) -> Looked {
        guard let all = try? Json.object(Crypto.string(bytes)) else { return .unusable(.damaged) }
        let version = Json.num(all, "v", 0)
        if version > PersonRecord.version { return .unusable(.newer) }
        guard version == PersonRecord.version, let snapshot = whole(all) else { return .unusable(.damaged) }
        return .here(snapshot)
    }

    /// nil: something in it is not as this phone writes it.
    private func whole(_ all: JSONObject) -> Snapshot? {
        guard let keys = all["keys"] as? JSONObject, let given = all["lists"] as? [Any] else { return nil }
        var snapshot = Snapshot()
        for (name, value) in keys {
            guard let role = Role(rawValue: name), let row = PersonRecord.key(value) else { return nil }
            if role == .now { snapshot.now = row } else { snapshot.next = row }
        }
        for value in given {
            guard let value = value as? JSONObject, let root = PersonKey(value["root"]), snapshot.lists[root] == nil,
                  let kept = list(value["entries"], of: root) else { return nil }
            snapshot.lists[root] = kept
        }
        if let now = snapshot.now {
            guard now.by == nil, now.join == nil, let root = now.root, let list = snapshot.lists[root]?.list else { return nil }
            guard list.entries.contains(where: { $0.brings(now.key) }) else { return nil } // the list it is in with is gone
        } else if snapshot.next == nil || !snapshot.lists.isEmpty {
            return nil // every change leaves a key, and a list only comes with the key that is in it
        }
        if let next = snapshot.next, Set([next.root == nil, next.by == nil, next.join == nil]).count > 1 { return nil }
        return snapshot
    }

    private static func key(_ value: Any) -> Row? {
        guard let value = value as? JSONObject, let key = PersonKey(value["key"]) else { return nil }
        let row = Row(key: key, root: PersonKey(value["root"]), by: PersonKey(value["by"]), join: PersonEntry.join(value["join"]))
        let unread = (value["root"] != nil && row.root == nil) || (value["by"] != nil && row.by == nil) || (value["join"] != nil && row.join == nil)
        return unread ? nil : row
    }

    private func list(_ value: Any?, of root: PersonKey) -> Kept? {
        guard let rows = value as? [Any] else { return nil }
        var entries = [PersonEntry]()
        var days = [String: Seen]()
        for value in rows {
            guard let value = value as? JSONObject, let entry = checked(value["entry"]), entry.root == root, days[entry.id] == nil,
                  let seen = value["seen"] as? Double, abs(seen) < 9e15, let before = value["before"] as? Bool else { return nil }
            entries.append(entry)
            days[entry.id] = Seen(seen: Int64(seen), before: before)
        }
        return PersonList.restored(entries).map { Kept(list: $0, days: days) }
    }

    private func checked(_ value: Any?) -> PersonEntry? {
        let text = Json.write(value)
        if let have = good[text] { return have }
        guard let entry = PersonEntry(value) else { return nil }
        good[text] = entry
        return entry
    }

    // MARK: writing

    private static func written(_ snapshot: Snapshot) -> Bytes {
        var keys = JSONObject()
        for (role, row) in [(Role.now, snapshot.now), (Role.next, snapshot.next)] {
            guard let row = row else { continue }
            var value: JSONObject = ["key": row.key.text]
            if let root = row.root { value["root"] = root.text }
            if let by = row.by { value["by"] = by.text }
            if let join = row.join { value["join"] = join }
            keys[role.rawValue] = value
        }
        let lists: [JSONObject] = snapshot.lists.sorted { $0.key < $1.key }.map { root, kept -> JSONObject in
            let rows: [JSONObject] = kept.list.entries.map { entry -> JSONObject in
                let day = kept.days[entry.id] ?? Seen(seen: 0, before: true)
                return ["entry": entry.json, "seen": day.seen, "before": day.before]
            }
            return ["root": root.text, "entries": rows]
        }
        return Crypto.utf8(Json.write(["v": version, "keys": keys, "lists": lists] as JSONObject))
    }

    /// After each good change: a marker that could not be written, or was removed, comes back.
    private func mark() {
        if let _ = try? files.read(PersonRecord.marker) { return }
        try? files.write(PersonRecord.marker, []) // the record stands; the next change tries again
    }
}

extension PersonEntry {
    /// Whether the device `key` came into the list by this entry.
    func brings(_ key: PersonKey) -> Bool {
        switch self {
        case .open(let e): return e.key == key
        case .add(let e): return e.key == key
        case .remove, .leave: return false
        }
    }
}
