// What it is: the companies this phone is leaving although they are off its list already ("Delete … on all my devices").
// Owns: the kept wish – the bare pairing (seed, device id, PCs, meeting server, membership without the company's private key) with
// the time of the person's wish, under its own key of the keychain store, so no reader of Companies ever meets it; the mark of a
// company that only has to go from this phone still (a PC said so: written before anything else happens, so a killed app finishes at
// its next start); the end of both – told, turned away for good, or withdrawn because the person joined that company again – and the
// quiet telling (LeaveTeller): one connection without an entrance or a page per wish, which asks each PC it reaches phone.leave {at}
// and closes at the first yes. A PC that refuses (an older one does not know `at`) leaves the wish as it is.
// Never: touches the list, a page or web storage (AppModel does), opens a connection for a company that is still on the list, or
// writes a key to a log.
import Foundation

public final class Leaving {
    /// A wish no PC has taken yet; `key` is this phone's own public key in that company. `here`: the company is not off this phone yet.
    public struct Wish: Equatable {
        public let key: String
        public let paired: Paired
        public let at: Int64
        public let here: Bool
    }

    /// A PC that has removed this phone ends its handshake each time – so may one that is just quitting. Only so many refusals, each at
    /// least this long after the one before, mean the first.
    static let refusalsMax = 3
    static let refusalApartMs: Int64 = 3_600_000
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

    /// The person wants out on all devices, at `at`: kept before anything of the company goes.
    public func keep(_ paired: Paired, at: Int64, port: Int) {
        var row: JSONObject = ["key": Leaving.key(paired), "port": Double(port), "at": Double(at), "relay": paired.relay, "seed": paired.seed, "deviceId": paired.deviceId, "here": true,
                               "pcs": (try? Json.parse(paired.pcsJson)) ?? [Any]()]
        if let company = paired.company { row["company"] = company.json }
        put(row)
    }

    /// A PC knows already (it took the wish, or told this phone): nothing is left to tell, only this phone's own copy goes.
    public func heard(_ paired: Paired, port: Int) { put(["key": Leaving.key(paired), "port": Double(port)]) }

    /// The companies that have to go from this phone still: their list entry and their page's data (its origin's port).
    public var unfinished: [(key: String, port: Int)] {
        lock.guarded { rows }.filter { $0["seed"] == nil || $0["here"] as? Bool == true }.compactMap { row in Json.str(row, "key").map { ($0, Json.num(row, "port", 0)) } }
    }

    /// The company of `key` is off this phone, its page's data too: a mark has done its work, a wish stays until a PC took it.
    public func removed(_ key: String) {
        change { rows in
            rows.removeAll { Json.str($0, "key") == key && $0["seed"] == nil }
            if let index = rows.firstIndex(where: { Json.str($0, "key") == key }) { rows[index]["here"] = nil }
        }
    }

    /// The wish is told (or void): nothing of that pairing is left.
    public func finished(_ key: String) { change { $0.removeAll { Json.str($0, "key") == key } } }

    /// The person has the company of `paired` on this phone (again): a wish from an earlier membership is withdrawn. Returns its keys.
    @discardableResult
    public func joined(_ paired: Paired) -> [String] {
        let own = Leaving.key(paired)
        let old = wishes.filter { wish in
            if wish.key == own { return false }
            if let left = wish.paired.company, let joined = paired.company { return left.companyPub == joined.companyPub }
            return wish.paired.pcs.contains { pc in paired.pcs.contains { $0.fingerprint == pc.fingerprint } } // one of them was paired before companies had a key
        }.map { $0.key }
        if !old.isEmpty { change { $0.removeAll { old.contains(Json.str($0, "key") ?? "") } } }
        return old
    }

    /// The wishes no PC has taken yet.
    public var wishes: [Wish] {
        lock.guarded { rows }.compactMap { row in
            guard let key = Json.str(row, "key"), let paired = Companies.paired(row) else { return nil }
            return Wish(key: key, paired: paired, at: Int64(row["at"] as? Double ?? 0), here: row["here"] as? Bool == true)
        }
    }

    /// A pinned PC that is online ended the handshake of `key`; true when that now means it has removed this phone.
    func turnedAway(_ key: String, now: Int64) -> Bool {
        var enough = false
        change { rows in
            guard let index = rows.firstIndex(where: { Json.str($0, "key") == key && $0["seed"] != nil }) else { return }
            let count = Json.num(rows[index], "refusals", 0)
            if count > 0 && now - Int64(rows[index]["refusedAt"] as? Double ?? 0) < Leaving.refusalApartMs { return }
            rows[index]["refusals"] = Double(count + 1)
            rows[index]["refusedAt"] = Double(now)
            enough = count + 1 >= Leaving.refusalsMax
        }
        return enough
    }

    private func put(_ row: JSONObject) {
        change { rows in
            rows.removeAll { Json.str($0, "key") == Json.str(row, "key") }
            rows.append(row)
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
    /// stands while the app runs, so a PC that comes online hears the wish then. A company still on the list has its own connection.
    public func tryNow() {
        for wish in leaving.wishes where !wish.here {
            lock.lock()
            let running = open[wish.key]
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
        link.onTurnedAway { [weak self] in if let self = self, self.leaving.turnedAway(wish.key, now: Clock.nowMs()) { self.told(wish.key) } }
        link.pageLink.onLinked { [weak self, weak link] in
            link?.pageLink.appCall(LeaveTeller.method, ["at": wish.at]) { result in
                if case .success(let value) = result, (value as? JSONObject)?["ok"] as? Bool == true { self?.told(wish.key) } else { link?.refused() } // the next PC is asked
            }
        }
        link.startQuiet()
    }

    private func told(_ key: String) { leaving.finished(key); stop(key) }
}
