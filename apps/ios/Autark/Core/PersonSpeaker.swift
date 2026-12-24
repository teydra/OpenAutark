// What the app does in this phone's name (My ID), as the desktop's runtime/person/speaker.ts: begins a My ID, joins one, lets a device in,
// removes, leaves, takes and gives lists, and signs for its connections.
// - Every step reads the record anew and is on the disk before its result is handed out. So nobody ever holds a yes of this device that it
//   would not know of after the app was ended.
// - R, the key a My ID begins with, signs the first device and lives nowhere but inside `begin`.
// - No private key is ever handed out, and `sign` refuses every text of the list, so no connection can be talked into signing an entry.
// Joining goes: newKey, then the digits (another piece), then joinBy, which gives the new key's word to the device that lets it in, then
// joined with the list that one sends. A device that is in one My ID proves the digits first and leaves only then, so a wrong digit costs
// it nothing: newKey works while it is still in, joinBy does not.
// After a step that threw, ask the store for a new speaker: the record may hold the new state already.
// Owns: the order of those steps and the private keys while the app runs. Never: the rule (PersonList), a connection.
import Foundation

final class PersonSpeaker {
    private let record: PersonRecord
    private let vault: PersonVault
    private let clock: () -> Int64
    private var now: PersonOwn?
    private var next: PersonOwn?
    /// The key in the record cannot speak here, so it does not count as being in.
    private var silent: Bool
    private var checked = 0

    init(record: PersonRecord, vault: PersonVault, clock: @escaping () -> Int64, now: PersonOwn?, next: PersonOwn?, silent: Bool) {
        self.record = record
        self.vault = vault
        self.clock = clock
        self.now = now
        self.next = next
        self.silent = silent
    }

    // MARK: beginning and joining

    /// A new My ID with this device as its first one. Not while it is in another: it leaves that one first. `another`: the number of the one just
    /// begun belongs to somebody else, so a new one takes its place while no other device was ever in it.
    func begin(another: Bool = false) throws {
        try record.alone {
            try free(try snapshot(), another)
            let own = try PersonOwn.made(in: vault)
            let r = try PersonOwn.passing() // gone when this function ends
            let open = PersonEntry.Open(root: r.key, key: own.key, yes: try r.signed(PersonEntry.openText(r.key, own.key)), sig: try own.signed(PersonEntry.firstText(r.key, own.key)))
            try record.change { snapshot in
                try free(snapshot, another)
                snapshot.now = PersonRecord.Row(key: own.key, root: r.key)
                snapshot.next = nil
                snapshot.keep(PersonList(open), today { _ in false })
            }
            now = own
            next = nil
            silent = false
            clear()
        }
    }

    /// The person's word that a lost or damaged record is to be put aside. The other devices still list this one's old key.
    func startOver() throws {
        try record.alone {
            switch try record.look() {
            case .unusable(.lost), .unusable(.damaged): break
            default: throw AutarkError("The list of your devices on this phone is fine.")
            }
            try record.putAside(String(clock()))
            now = nil
            next = nil
            silent = false
        }
    }

    /// A new key to join with; its public half. Each try needs a new one, because a key comes into a list once and never again.
    func newKey() throws -> PersonKey {
        try record.alone {
            _ = try snapshot()
            let own = try PersonOwn.made(in: vault)
            try record.change { $0.next = PersonRecord.Row(key: own.key) }
            next = own
            clear()
            return own.key
        }
    }

    /// The new key's word that it comes into the My ID `root` through the device `by`. The same question gets the same answer; another one needs a
    /// new key. A failure: by what this device still holds of that My ID, `joined` would say so afterwards; so it gives no word, and the other
    /// device lets in no key that nobody will use.
    func joinBy(root: PersonKey, by: PersonKey, join: String) throws -> Result<PersonSignature, PersonList.NoJoin> {
        guard PersonEntry.join(join) != nil, root != by else { throw AutarkError("The other device sent something unreadable.") }
        return try record.alone {
            let no: PersonList.NoJoin? = try record.change { snapshot in
                try free(snapshot)
                if let no = snapshot.lists[root]?.list.cannotJoin(by: by) { return no }
                guard let own = next, var row = snapshot.next, row.key == own.key, own.key != root, own.key != by else { throw AutarkError("There is no key to join with.") }
                if row.root != nil, row.root != root || row.by != by || row.join != join { throw AutarkError("This key is already on its way to another device.") }
                row.root = root
                row.by = by
                row.join = join
                snapshot.next = row
                return nil
            }
            if let no = no { return .failure(no) }
            guard let own = next else { throw AutarkError("There is no key to join with.") }
            return .success(try own.signed(PersonEntry.joinText(root, by: by, key: own.key, join: join)))
        }
    }

    enum Joined: String { case `in`, refused, removed, finished }

    /// The list that `by` sent after it let the new key in. `told`: what other devices answered when asked for removals. `in`: from now on this
    /// device is in, and its old key is gone. `refused`: that is no list with both in it. `removed`: one of the two is out by a removal. `finished`:
    /// that My ID takes nobody any more. Nothing changes unless it is `in`.
    func joined(_ given: Any?, told: [Any] = []) throws -> Joined {
        try record.alone {
            let answer: Joined = try record.change { snapshot in
                try free(snapshot)
                guard let own = next, let row = snapshot.next, row.key == own.key, let root = row.root, let by = row.by else { throw AutarkError("There is no key to join with.") }
                guard let first = PersonList.first(given, root: root, me: own.key, by: by) else { return .refused }
                switch first.joinList(me: own.key, by: by, held: snapshot.lists[root]?.list, told: told) {
                case .failure(.removed): return .removed
                case .failure(.finished): return .finished
                case .success(let list):
                    snapshot.now = PersonRecord.Row(key: own.key, root: root)
                    snapshot.next = nil
                    snapshot.keep(list, today { !$0.brings(own.key) })
                    return .in
                }
            }
            if answer == .in {
                now = next
                next = nil
                silent = false
                clear()
            }
            return answer
        }
    }

    // MARK: what the person presses

    enum LetIn: Equatable {
        case entry(PersonEntry)
        case no(PersonList.NoRoom)
        /// The new device's word does not hold.
        case refused
    }

    /// Lets the device `key` in; `sig` is its word (joinBy).
    func letIn(_ key: PersonKey, join: String, sig: PersonSignature) throws -> LetIn {
        try asMe { list, me, keep in
            if let why = list.cannotLetIn(key, me: me.key) { return .no(why) }
            guard PersonEntry.join(join) != nil else { return .refused }
            let root = list.open.root
            let entry = PersonEntry.add(PersonEntry.Add(root: root, by: me.key, key: key, join: join, yes: try me.signed(PersonEntry.addText(root, by: me.key, key: key, join: join)), sig: sig))
            guard entry.signaturesOk() else { return .refused }
            keep(list.joined([entry]))
            return .entry(entry)
        }
    }

    enum Removed: Equatable {
        case entry(PersonEntry)
        /// Others would fall by now, so the person has to be asked again.
        case changed
        /// There is nothing to remove.
        case nothing
        /// This device has signed as many removals as one may; another device can still do it.
        case full
    }

    /// Removes `target`. `asked`: the devices the person was shown as falling with it (fallsWith); `mine`: those of them that stay.
    func remove(_ target: PersonKey, mine: [PersonKey], asked: [PersonKey]) throws -> Removed {
        try asMe { list, me, keep in
            guard Set(list.fallsWith(target, me: me.key).map(\.key)) == Set(asked) else { return .changed }
            switch list.removal(of: target, me: me.key, mine: mine) {
            case nil: return .nothing
            case .full?: return .full
            case .sign(let out, let stay)?:
                let root = list.open.root
                let sig = try me.signed(PersonEntry.removeText(root, by: me.key, out: out, stay: stay))
                let entry = PersonEntry.remove(PersonEntry.Remove(root: root, by: me.key, out: out, stay: stay, sig: sig))
                keep(list.joined([entry]))
                return .entry(entry)
            }
        }
    }

    /// This device goes. Its key stays until a new one replaces it, so that it can still say so to the others (`give`).
    @discardableResult
    func leave() throws -> PersonEntry {
        try asMe { list, me, keep in
            guard PersonSpeaker.has(list, me.key) else { throw AutarkError("This device is in no My ID.") }
            let entry = PersonEntry.leave(PersonEntry.Leave(root: list.open.root, by: me.key, sig: try me.signed(PersonEntry.leaveText(list.open.root, by: me.key))))
            keep(list.joined([entry]))
            return entry
        }
    }

    // MARK: with another device; the connection has proved its key

    /// How many signatures of other devices were checked so far. Each takes milliseconds.
    var looks: Int { record.alone { checked } }

    struct Took: Equatable {
        /// How many entries were new here.
        let news: Int
        let refused: Int
        let newer: Bool
        /// Too many signatures in it did not hold, so the rest was not looked at. What held is kept all the same.
        let stopped: Bool
        /// How many signatures were checked that brought nothing.
        let useless: Int
    }

    /// Takes the list of the device `from`; nil: nothing is taken from that one.
    func take(from: PersonKey, _ given: Any?) throws -> Took? {
        try asMe { list, me, keep in
            let before = checked
            guard let taken = list.take(given, me: me.key, from: from, library: counted) else { return nil }
            keep(taken.list)
            return Took(news: taken.list.entries.count - list.entries.count, refused: taken.refused, newer: taken.newer, stopped: taken.stopped,
                        useless: useless(since: before, list, taken.list))
        }
    }

    struct Heard: Equatable {
        /// It does, and this device is out from now on.
        let holds: Bool
        let news: Int
        let useless: Int
        let stopped: Bool
    }

    /// `from` says that this device is out. When `from` is in by the own list, the way down to the signer is first taken like any list of that
    /// device: what is right in it stays, whatever becomes of the notice, and is not checked again with the next one.
    func hear(from: PersonKey, _ notice: Any?) throws -> Heard {
        try asMe { list, me, keep in
            let before = checked
            let way = list.take((notice as? JSONObject)?["chain"], me: me.key, from: from, library: counted)
            let wider = way?.list ?? list
            let stopped = way?.stopped ?? false
            let after = stopped ? nil : wider.hear(notice, me: me.key, from: from, library: counted)
            let kept = after ?? wider
            keep(kept)
            return Heard(holds: after != nil, news: kept.entries.count - list.entries.count, useless: useless(since: before, list, kept), stopped: stopped)
        }
    }

    /// Why this device could not come into `root` through `by`, as far as it knows by itself; asked before it leaves another My ID.
    func mayJoin(root: PersonKey, by: PersonKey) throws -> PersonList.NoJoin? { try snapshot().lists[root]?.list.cannotJoin(by: by) }

    /// The steps from the first device to this one, for a device that never heard of it (`meet` there); nil: it is not in.
    func way() throws -> [PersonEntry]? {
        try record.alone {
            let (list, me) = try mine(try snapshot())
            return PersonSpeaker.has(list, me.key) ? list.chain(to: me.key)?.entries : nil
        }
    }

    /// The device `from` stands nowhere in the list here and shows its way. What it gets for it; nil: that way does not hold.
    func meet(from: PersonKey, _ way: Any?) throws -> PersonList.Given? {
        try asMe { list, me, keep in
            guard let wider = list.meet(way, me: me.key, from: from, library: counted) else { return nil }
            let given = wider.give(me: me.key, to: from)
            if case .list? = given { keep(wider) } // one that is out changes nothing here
            return given
        }
    }

    /// What the device `to` gets from this one.
    func give(to: PersonKey) throws -> PersonList.Given? {
        try record.alone {
            let (list, me) = try mine(try snapshot())
            return list.give(me: me.key, to: to)
        }
    }

    /// Whether `key` is another device of this person right now. Only such a one may ever be given a company.
    func trusts(_ key: PersonKey) throws -> Bool {
        try record.alone {
            let (list, me) = try mine(try snapshot())
            return list.standing.together(me.key, key)
        }
    }

    /// What shows the meeting server and a new device that this one was let in; nil: it is not in.
    func proof() throws -> PersonProof? {
        try record.alone {
            let (list, me) = try mine(try snapshot())
            return PersonSpeaker.has(list, me.key) ? PersonProof(of: me.key, in: list) : nil
        }
    }

    /// Signs what a connection needs, with the key this device is in with or the one it joins with. Never an entry of a list.
    func sign(_ data: Bytes, as role: PersonRecord.Role = .now) throws -> String {
        try record.alone {
            guard let own = role == .now ? now : next else { throw AutarkError("There is no key to sign with.") }
            if data.starts(with: Crypto.utf8("wf-person-")) { throw AutarkError("This text is not for a connection.") }
            return own.sign(data)
        }
    }

    // MARK: how every step runs

    /// The record as it is now; an empty one when there is none yet.
    private func snapshot() throws -> PersonRecord.Snapshot {
        switch try record.look() {
        case .here(let snapshot): return snapshot
        case .none: return PersonRecord.Snapshot()
        case .unusable(let why): throw PersonRecord.Unfit(why: why)
        }
    }

    private func asMe<T>(_ work: (PersonList, PersonOwn, (PersonList) -> Void) throws -> T) throws -> T {
        try record.change { snapshot in
            let (list, me) = try mine(snapshot)
            var after: PersonList?
            let result = try work(list, me) { after = $0 }
            if let after = after { snapshot.keep(after, today { _ in false }) }
            return result
        }
    }

    /// This device's key and list, when it is the key this app opened and may speak with.
    private func mine(_ snapshot: PersonRecord.Snapshot) throws -> (list: PersonList, me: PersonOwn) {
        guard let me = now, let row = snapshot.now, row.key == me.key, let list = row.root.flatMap({ snapshot.lists[$0]?.list }) else {
            throw AutarkError("This device has no My ID that it can speak for.")
        }
        return (list, me)
    }

    /// Throws while this device is in a My ID with a key that works: there it leaves first, or the others would list it for good.
    private func free(_ snapshot: PersonRecord.Snapshot, _ another: Bool = false) throws {
        let look = PersonLook(.here(snapshot))
        if another, look.list?.entries.count == 1 { return } // only its own first entry: nobody else can list it
        if !silent, look.is == .in { throw AutarkError("This device is in a My ID. It has to leave it first.") }
    }

    private static func has(_ list: PersonList, _ key: PersonKey) -> Bool {
        let standing = list.standing
        return standing.finished == nil && standing.now.contains(key)
    }

    private func today(_ before: @escaping (PersonEntry) -> Bool) -> (PersonEntry) -> PersonRecord.Seen {
        let seen = clock()
        return { PersonRecord.Seen(seen: seen, before: before($0)) }
    }

    /// The check of what another device sends, counted.
    private func counted(_ key: Bytes, _ text: Bytes, _ signature: Bytes) -> Bool {
        checked += 1
        return PersonKey.library(key, text, signature)
    }

    private func useless(since before: Int, _ old: PersonList, _ new: PersonList) -> Int {
        checked - before - PersonSpeaker.signatures(new) + PersonSpeaker.signatures(old)
    }

    /// How many signatures stand in a list: an `open` and an `add` have two.
    private static func signatures(_ list: PersonList) -> Int {
        list.entries.reduce(0) { all, entry in
            switch entry {
            case .open, .add: return all + 2
            case .remove, .leave: return all + 1
            }
        }
    }

    /// Drops the private halves that the record names no more. When it cannot be read, or the vault cannot say, the next new key does it.
    private func clear() {
        guard case .here(let snapshot)? = try? record.look() else { return }
        PersonOwn.clear(vault, but: [snapshot.now?.key, snapshot.next?.key].compactMap { $0 })
    }
}
