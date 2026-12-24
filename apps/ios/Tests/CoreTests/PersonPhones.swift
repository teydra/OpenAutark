// Owns: the phones in the tests of My ID, as the desktop's test/unit/person/pcs.ts has its PCs: a disk and a keychain in memory that a test
// can close, fill up, change and stop at any write, a clock it sets, and what two phones do with each other. Never: a test, a real keychain.
import Foundation
@testable import AutarkCore

/// Disk and keychain of one phone. They outlive the app on it.
final class PhonePlace: PersonFiles, PersonVault {
    var files = [String: Bytes]()
    var keys = [String: String]()
    /// The keychain does not open right now.
    var shut = false
    /// Keys that do not open, whatever the others do.
    var stuck = Set<String>()
    /// The disk cannot be read right now.
    var blind = false
    /// No file can be written any more.
    var full = false
    /// How many steps at disk and keychain the app still makes before it is ended; nil: it lives on.
    var lives: Int? { didSet { if lives != nil, oldValue == nil { ended = false } } }
    private(set) var ended = false
    private(set) var writes = 0

    struct Ended: Error {}

    private func step() throws {
        guard let left = lives else { return }
        if left <= 0 { ended = true; throw Ended() }
        lives = left - 1
    }

    // MARK: the disk

    func read(_ name: String) throws -> Bytes? {
        if blind { throw AutarkError("The disk is not open yet.") }
        return files[name]
    }

    /// As PersonFolder: beside the old file first, then in its place. The app can be ended before, in the middle and after.
    func write(_ name: String, _ bytes: Bytes) throws {
        writes += 1
        try step()
        if full { throw AutarkError("disk full") }
        files[name + ".new"] = Bytes(bytes.prefix(bytes.count / 2))
        try step()
        files[name + ".new"] = nil
        files[name] = bytes
        try step()
    }

    func move(_ name: String, to other: String) throws {
        writes += 1
        try step()
        guard let bytes = files.removeValue(forKey: name) else { throw AutarkError("There is no such file.") }
        files[other] = bytes
        try step()
    }

    func remove(_ name: String) throws {
        writes += 1
        try step()
        files[name] = nil
        try step()
    }

    // MARK: the keychain

    func read(_ name: String) -> PersonVaultLook {
        if shut || stuck.contains(name) { return .shut }
        guard let value = keys[name] else { return .none }
        return .here(value)
    }

    func keep(_ name: String, _ value: String) -> Bool {
        writes += 1
        guard !shut, (try? step()) != nil else { return false }
        keys[name] = value
        return (try? step()) != nil
    }

    func drop(_ name: String) {
        writes += 1
        guard !shut, (try? step()) != nil else { return }
        keys[name] = nil
        _ = try? step()
    }

    func names() -> [String]? { shut ? nil : Array(keys.keys) }
}

/// A phone with the app on it, which speaks from its first start on.
final class TestPhone {
    static let begin: Int64 = 1_798_070_400_000 // 24 December 2026
    static let day: Int64 = 86_400_000

    let place: PhonePlace
    var day = 0
    /// The clock of a test that lets time pass by itself.
    var time: TestTime?
    var now: Int64 { (time?.at ?? TestPhone.begin) + Int64(day) * TestPhone.day }
    private(set) var speaker: PersonSpeaker!

    init(_ place: PhonePlace = PhonePlace()) throws {
        self.place = place
        try restart()
    }

    /// As the app has it after a start: nothing is remembered but what lies in its place.
    var store: PersonStore { PersonStore(files: place, vault: place) { [unowned self] in self.now } }
    var look: PersonLook { get throws { try store.look() } }
    var me: PersonKey { get throws { try found(try look.me) } }
    var root: PersonKey { get throws { try found(try look.root) } }
    /// Who is in, by the list here.
    var there: Set<PersonKey> { get throws { Set(try found(try look.list).standing.now) } }
    var entries: [PersonEntry] { get throws { try found(try look.list).entries } }

    /// The app ends and starts again.
    func restart(anew: Bool = false) throws {
        guard case .speaker(let one) = try store.speak(anew: anew) else { throw AutarkError("cannot speak") }
        speaker = one
    }

    /// The new key's word is given and `older` let it in, up to the list that comes back.
    func isLetIn(by older: TestPhone) throws -> Result<Any?, PersonList.NoJoin> {
        _ = try speaker.newKey()
        return try asks(older)
    }
    func asks(_ older: TestPhone) throws -> Result<Any?, PersonList.NoJoin> {
        let key = try found(try look.joining).key
        let join = Crypto.b64url(Crypto.random(16))
        switch try speaker.joinBy(root: try older.root, by: try older.me, join: join) {
        case .failure(let no): return .failure(no)
        case .success(let word):
            guard case .entry = try older.speaker.letIn(key, join: join, sig: word) else { throw AutarkError("not let in") }
            return .success(try older.lists(for: key))
        }
    }
    func lists(for key: PersonKey) throws -> Any? {
        guard case .list(let list)? = try speaker.give(to: key) else { throw AutarkError("nothing to give") }
        return overTheLine(list.map(\.json))
    }

    /// Joins through `older`; "in", or why not.
    @discardableResult
    func joins(_ older: TestPhone, told: [Any] = []) throws -> String {
        switch try isLetIn(by: older) {
        case .failure(let no): return no.rawValue
        case .success(let list): return try speaker.joined(list, told: told).rawValue
        }
    }

    /// The two connect and each says what it has for the other.
    func meets(_ other: TestPhone) throws {
        try tells(other)
        try other.tells(self)
    }
    func tells(_ other: TestPhone) throws {
        switch try speaker.give(to: try other.me) {
        case .list(let list)?: _ = try other.speaker.take(from: try me, overTheLine(list.map(\.json)))
        case .notice(let notice)?: _ = try other.speaker.hear(from: try me, overTheLine(notice.json))
        case nil: break
        }
    }

    /// Removes `target`; `mine` stay, and the person was asked about every one in `asked`.
    func removes(_ target: PersonKey, asked: [PersonKey] = [], mine: [PersonKey] = []) throws -> PersonSpeaker.Removed {
        try speaker.remove(target, mine: mine, asked: asked)
    }

    /// Puts a device with a fixed key and a finished list here, as if it had come that far by itself, and starts the app.
    func stands(as one: Named, _ list: PersonList) throws {
        place.keys[one.text] = Crypto.b64url(one.seed)
        try PersonRecord(place).change { snapshot in
            snapshot.now = PersonRecord.Row(key: one.key, root: list.open.root)
            snapshot.keep(list) { _ in PersonRecord.Seen(seen: TestPhone.begin, before: false) }
        }
        try restart()
    }
}

func found<T>(_ value: T?) throws -> T {
    guard let value = value else { throw AutarkError("It is not there.") }
    return value
}

/// Whether the removal was signed.
func done(_ removed: PersonSpeaker.Removed) -> Bool { if case .entry = removed { return true } else { return false } }
/// Whether the device was let in.
func done(_ letIn: PersonSpeaker.LetIn) -> Bool { if case .entry = letIn { return true } else { return false } }
