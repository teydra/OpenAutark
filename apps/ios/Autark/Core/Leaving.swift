// What it is: the companies this phone is leaving although they are off its list already: the person on all their devices ("Remove …
// from …"), or this phone alone ("Delete from this phone").
// Owns: the kept wish – the bare pairing (seed, device id, PCs, meeting server, membership without the company's private key) with
// the time of the person's wish, under its own key of the keychain store, so no reader of Companies ever meets it; the mark of a
// company that has to go from this phone still (written before anything else happens, so a killed app finishes at its next start); the
// end of a wish – told, or withdrawn because the person joined that company again – which never ends the mark: only WebKit's own word that
// the page's data is gone does, and the telling never waits for that; and the quiet telling (LeaveTeller): one connection without an
// entrance or a page per wish, which asks each PC it reaches phone.leave {at}, or phone.forget with this phone's signed goodbye, and
// closes at the first yes. A PC that refuses leaves the wish as it is; one every PC turned away rests and is tried once a day. A wish
// nobody took ends after a year, as the PCs forget one.
// Never: touches the list, a page or web storage (AppModel does), opens a connection for a company that is still on the list, or
// writes a key to a log.
import Foundation

public final class Leaving {
    /// A wish no PC has taken yet; `key` is this phone's own public key in that company. `here`: the company is on the list still.
    public struct Wish: Equatable {
        public let key: String
        public let paired: Paired
        public let at: Int64
        public let here: Bool
        /// Only this phone goes; the person stays on their other devices.
        public let alone: Bool
    }

    /// A PC that has removed this phone ends its handshake each time – so may one that is just quitting, and the line between them can end
    /// it too. After so many refusals of every PC, each at least this long after the one before, the wish rests: no refusal ends it.
    static let refusalsMax = 3
    static let refusalApartMs: Int64 = 3_600_000
    /// How long a resting wish waits after the last refusal of each PC.
    static let restMs: Int64 = 24 * 3_600_000
    /// How long a wish waits for a PC (the desktop's GONE_MS).
    static let keepMs: Int64 = 365 * 24 * 3_600_000
    private static let storeKey = "leaving"

    private let store: StringStore
    private let lock = NSLock()
    private var rows = [JSONObject]()

    public init(store: StringStore) {
        self.store = store
        let saved = store.get(Leaving.storeKey).flatMap { try? Json.parse($0) } as? [Any] ?? []
        rows = saved.compactMap { $0 as? JSONObject }.filter { Json.str($0, "key") != nil }
    }

    /// This phone's own public key in the company of `paired`: new with every pairing, so it names this membership and no later one.
    public static func key(_ paired: Paired) -> String {
        Crypto.fromB64url(paired.seed).map { Crypto.b64url(Crypto.ed25519Public(seed: $0)) } ?? ""
    }

    /// This phone's signed goodbye in the company of `paired`; nil for a pairing from before companies had a key.
    public static func gone(_ paired: Paired, at: Int64) -> JSONObject? {
        guard let seed = Crypto.fromB64url(paired.seed), !paired.deviceId.isEmpty, paired.company != nil else { return nil }
        let own = key(paired)
        return ["ref": paired.deviceId, "key": own, "at": Double(at), "sig": Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8(Proofs.goneText(ref: paired.deviceId, key: own, at: at))))]
    }

    /// The person wants out at `at`, on all devices or (`alone`) on this phone: kept before anything of the company goes.
    public func keep(_ paired: Paired, at: Int64, port: Int, alone: Bool = false) {
        var row: JSONObject = ["key": Leaving.key(paired), "port": Double(port), "at": Double(at), "relay": paired.relay, "seed": paired.seed, "deviceId": paired.deviceId, "here": true, "page": true,
                               "pcs": (try? Json.parse(paired.pcsJson)) ?? [Any]()]
        if let company = paired.company { row["company"] = company.json }
        if alone { row["alone"] = true }
        put(row)
    }

    /// A PC knows already (it took the wish, or told this phone): nothing is left to tell, only this phone's own copy goes.
    public func heard(_ paired: Paired, port: Int) { put(["key": Leaving.key(paired), "port": Double(port), "page": true]) }

    /// The companies that have to go from this phone still: their list entry and their page's data (its origin's port).
    public var unfinished: [(key: String, port: Int)] {
        lock.guarded { rows }.filter { $0["page"] as? Bool == true }.compactMap { row in Json.str(row, "key").map { ($0, Json.num(row, "port", 0)) } }
    }

    /// The company of `key` is off the list: a wish may be told from now on, whatever its page's data still takes.
    public func offList(_ key: String) { edit(key) { $0["here"] = nil } }

    /// Its page's data is gone too: a mark has done its work, a wish stays until a PC took it.
    public func removed(_ key: String) { edit(key) { $0["here"] = nil; $0["page"] = nil } }

    /// The wish is told (or void): nothing of that pairing is left, only the mark while the page's data still has to go.
    public func finished(_ key: String) { edit(key) { row in row = row.filter { ["key", "port", "page"].contains($0.key) } } }

    /// The person has the company of `paired` on this phone (again): a wish from an earlier membership is withdrawn. Returns its keys. One
    /// for this phone alone stays: it names the old key only, so it ends the old row and never the new one.
    @discardableResult
    public func joined(_ paired: Paired) -> [String] {
        let own = Leaving.key(paired)
        let old = wishes.filter { wish in
            if wish.key == own || wish.alone { return false }
            if let left = wish.paired.company, let joined = paired.company { return left.companyPub == joined.companyPub }
            if wish.paired.company != nil { return false }
            if let by = paired.by { return wish.paired.pcs.contains { $0.fingerprint == by } } // the wish is from before companies had a key: the PC that answered this pairing
            return paired.company == nil && wish.paired.pcs.contains { pc in paired.pcs.contains { $0.fingerprint == pc.fingerprint } } // both are
        }.map { $0.key }
        for key in old { finished(key) }
        return old
    }

    /// The wishes no PC has taken yet.
    public var wishes: [Wish] {
        lock.guarded { rows }.compactMap { row in
            guard let key = Json.str(row, "key"), let paired = Companies.paired(row) else { return nil }
            return Wish(key: key, paired: paired, at: Int64(row["at"] as? Double ?? 0), here: row["here"] as? Bool == true, alone: row["alone"] as? Bool == true)
        }
    }

    /// The PC `by` is online and ended the handshake of `key`; true when the wish rests now (`rests`). One PC never speaks for the others:
    /// what this phone still has to say may be news to them.
    func turnedAway(_ key: String, by: String, now: Int64) -> Bool {
        change { rows in
            guard let index = rows.firstIndex(where: { Json.str($0, "key") == key && $0["seed"] != nil }),
                  let pcs = Companies.paired(rows[index])?.pcs.map({ $0.fingerprint }), pcs.contains(by) else { return }
            var refusals = rows[index]["refusals"] as? JSONObject ?? [:] // a count from before is one number for all PCs: it starts again
            let mine = refusals[by] as? JSONObject ?? [:]
            if let last = mine["at"] as? Double, now - Int64(last) < Leaving.refusalApartMs { return }
            refusals[by] = ["n": Double(Json.num(mine, "n", 0) + 1), "at": Double(now)] as JSONObject
            rows[index]["refusals"] = refusals
        }
        return rests(key, now: now)
    }

    /// Every PC of the wish has turned this phone away often enough, and the last time was within a day.
    func rests(_ key: String, now: Int64) -> Bool {
        guard let row = lock.guarded({ rows }).first(where: { Json.str($0, "key") == key && $0["seed"] != nil }), let pcs = Companies.paired(row)?.pcs else { return false }
        let refusals = row["refusals"] as? JSONObject ?? [:]
        return pcs.allSatisfy { pc in
            let mine = refusals[pc.fingerprint] as? JSONObject ?? [:]
            guard Json.num(mine, "n", 0) >= Leaving.refusalsMax, let last = mine["at"] as? Double else { return false }
            return (0..<Leaving.restMs).contains(now - Int64(last))
        }
    }

    /// Ends the wishes no PC took in a year; returns their keys.
    func tidy(now: Int64) -> [String] {
        let old = wishes.filter { !$0.here && now - $0.at > Leaving.keepMs }.map { $0.key }
        for key in old { finished(key) }
        return old
    }

    private func put(_ row: JSONObject) {
        change { rows in
            rows.removeAll { Json.str($0, "key") == Json.str(row, "key") }
            rows.append(row)
        }
    }

    /// Changes the row of `key`; one that holds neither a wish nor a mark any more goes.
    private func edit(_ key: String, _ how: (inout JSONObject) -> Void) {
        change { rows in
            guard let index = rows.firstIndex(where: { Json.str($0, "key") == key }) else { return }
            how(&rows[index])
            if rows[index]["seed"] == nil && rows[index]["page"] == nil { rows.remove(at: index) }
        }
    }

    private func change(_ edit: (inout [JSONObject]) -> Void) {
        lock.lock(); defer { lock.unlock() }
        edit(&rows)
        store.put(Leaving.storeKey, rows.isEmpty ? nil : Json.write(rows as [Any]))
    }
}

/// Tells the kept wishes, quietly.
public final class LeaveTeller {
    /// The device's method by which a phone takes its person out of the company on all their devices (apps/desktop runtime/rpc/handlers/phone-use.ts).
    public static let method = "phone.leave"

    private let leaving: Leaving
    private let connector: WebSocketConnector
    private let lock = NSLock()
    private var open = [String: PhoneConnection]()

    public init(leaving: Leaving, connector: WebSocketConnector) {
        self.leaving = leaving
        self.connector = connector
    }

    /// The app started, came to the front, or has a network again: every wish gets its connection, one that has it tries at once. It
    /// stands while the app runs, so a PC that comes online hears the wish then; one every PC turned away rests for a day. A company still
    /// on the list has its own connection.
    public func tryNow() {
        let now = Clock.nowMs()
        for key in leaving.tidy(now: now) { stop(key) }
        for wish in leaving.wishes where !wish.here {
            lock.lock()
            let running = open[wish.key]
            if running == nil && leaving.rests(wish.key, now: now) { lock.unlock(); continue }
            let link = running ?? PhoneConnection(paired: wish.paired, connector: connector, status: { _, _ in })
            open[wish.key] = link
            lock.unlock()
            if running != nil { link.check() } else { begin(link, wish) }
        }
    }

    /// The pause between tries: short while the app is in front.
    public func front(_ isFront: Bool) { for link in lock.guarded({ Array(open.values) }) { link.front(isFront) } }

    /// The wish of `key` was withdrawn: its connection ends.
    public func stop(_ key: String) {
        guard let link = lock.guarded({ open.removeValue(forKey: key) }) else { return }
        spawn("autark-leaving-stop") { link.stop() } // never on the connection's own threads
    }

    private func begin(_ link: PhoneConnection, _ wish: Leaving.Wish) {
        link.onLeft { [weak self] answer in self?.leaving.finished(wish.key); answer(); later(milliseconds: PhoneConnection.leftFlushMs) { self?.stop(wish.key) } }
        link.onTurnedAway { [weak self] by in if let self = self, self.leaving.turnedAway(wish.key, by: by, now: Clock.nowMs()) { self.stop(wish.key) } }
        link.pageLink.onLinked { [weak self, weak link] in
            let heard: (Bool) -> Void = { ok in if ok { self?.told(wish.key) } else { link?.refused() } } // the next PC is asked
            if wish.alone { link?.pageLink.forget(Leaving.gone(wish.paired, at: wish.at), heard); return }
            link?.pageLink.appCall(LeaveTeller.method, ["at": wish.at]) { result in
                if case .success(let value) = result { heard((value as? JSONObject)?["ok"] as? Bool == true) } else { heard(false) }
            }
        }
        link.startQuiet()
    }

    private func told(_ key: String) { leaving.finished(key); stop(key) }
}

extension PageLink {
    /// Asks the device to take this phone off the company's list, with its signed goodbye; an older device refuses that and is asked once
    /// more without.
    func forget(_ gone: JSONObject?, _ done: @escaping (Bool) -> Void) {
        appCall(UseLink.forgetMethod, gone.map { ["gone": $0] } ?? [:]) { [weak self] result in
            if case .success(let value) = result, (value as? JSONObject)?["ok"] as? Bool == true { return done(true) }
            if gone != nil, case .failure(let refusal) = result, refusal.code != "unavailable", let self = self { return self.forget(nil, done) }
            done(false)
        }
    }
}
