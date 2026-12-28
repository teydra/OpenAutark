// What it is: the companies this phone's person has on their other devices, or had on this phone, each to be added with one tap.
// Owns: the question for them on the open link ({t:'companies', offers}) and the answer; the tap ({t:'add'}) with a fresh key of its own,
// signed by the key of the link it goes over, and what comes back ({t:'added'}: the sealed-off company, a request to accept, a device that
// is off, or a sentence) – a company is taken only when it is the one asked for and for that fresh key; and the companies deleted from
// this phone (DeletedCompanies: name, small logo, old key and signed goodbye for a year), offered again until they are back.
// A tap without an answer ends for the person after tapMs, or with its link; its key waits on for the answer, so a company that comes
// late is added still, and a second tap says the same key again: no device ever keeps an entry nobody uses.
// Never: adds a company nobody tapped, or gives the page a key, a code or a goodbye.
import Foundation

/// One company to add; `on`: the device it is on, `off`: that one is not online, `ask`: a person accepts there, `again`: it was deleted from this phone.
public struct Offer: Equatable {
    public let key: String
    public let name: String
    public var icon: String?
    public var on: String?
    public var off = false
    public var ask = false
    public var again = false
    var shifted = false

    static let most = 100
    static let nameMax = 80
    static let iconMax = 48_000

    init?(_ value: Any?) {
        guard let row = value as? JSONObject, let key = Json.str(row, "key"), Crypto.fromB64url(key)?.count == 32,
              let name = Offer.text(row["name"]) else { return nil }
        self.key = key
        self.name = name
        icon = Offer.picture(row["icon"])
        on = Offer.text(row["on"])
        off = row["off"] as? Bool == true
        ask = row["ask"] as? Bool == true
        shifted = row["shifted"] as? Bool == true
    }

    init(again row: DeletedCompanies.Row) {
        key = row.company
        name = row.name
        icon = row.icon
        again = true
        shifted = row.shifted
    }

    /// For the page.
    public var json: JSONObject {
        var out: JSONObject = ["key": key, "name": name]
        if let icon = icon { out["icon"] = icon }
        if let on = on { out["on"] = on }
        if off { out["off"] = true }
        if ask { out["ask"] = true }
        if again { out["again"] = true }
        if shifted { out["shifted"] = true }
        return out
    }

    static func text(_ value: Any?) -> String? {
        guard let text = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return String(text.prefix(nameMax))
    }

    static func picture(_ value: Any?) -> String? {
        guard let image = value as? String, image.hasPrefix("data:image/"), image.utf16.count <= iconMax else { return nil }
        return image
    }

    /// What the page lists: a device's offers, then the companies deleted here that no device offers; never one this phone holds.
    public static func list(_ offers: [Offer], deleted: [DeletedCompanies.Row], held: [String]) -> [Offer] {
        var seen = Set(held)
        return (offers + deleted.map { Offer(again: $0) }).filter { seen.insert($0.key).inserted }
    }
}

/// The offers on one open link.
public final class CompanyOffers {
    public enum Added: Equatable {
        case joined(Paired)
        case ask(code: String)
        case off(on: String?)
        case error(String)
    }

    public static let notAdded = "This company could not be added now. Try again in a moment."
    /// How long a question for the list waits for its answer.
    public static let listMs = 60_000
    /// How long a tap waits: a bit over what the PCs need at most, where a busy one starts the company first (follow-lock.ts, 5 min).
    public static let tapMs = 7 * 60_000

    private let link: PageLink
    private let paired: Paired
    private let name: String
    private let mark: String?
    private let waitMs: Int
    private let onList: () -> Void
    private let onAdded: (_ key: String, _ added: Added) -> Void
    private let lock = NSLock()
    private var offers = [Offer]()
    private var askedAt: Int64?
    private var keys = [String: (seed: Bytes, shifted: Bool)]() // the fresh key's seed of each company tapped, until its answer came
    private var tapped: (key: String, turn: Int)?
    private var turn = 0

    /// `paired`: the company of `link`; `name`: this phone's. Both listeners run on the link's threads.
    public init(link: PageLink, paired: Paired, name: String, mark: String?, waitMs: Int = CompanyOffers.tapMs, onList: @escaping () -> Void,
                onAdded: @escaping (_ key: String, _ added: Added) -> Void) {
        self.link = link
        self.paired = paired
        self.name = name
        self.mark = mark
        self.waitMs = waitMs
        self.onList = onList
        self.onAdded = onAdded
        link.onTold { [weak self] in self?.heard($0) }
        link.onLinked { [weak self] in self?.ended(); self?.ask() }
        link.onUnlinked { [weak self] in self?.ended() }
    }

    /// What the device last offered.
    public var list: [Offer] { lock.guarded { offers } }

    /// Asks for the list; one question at a time.
    public func ask() {
        guard link.linked else { return }
        let now = Clock.nowMs()
        let waits: Bool = lock.guarded {
            if let at = askedAt, now - at < Int64(min(waitMs, CompanyOffers.listMs)) { return true }
            askedAt = now
            return false
        }
        if waits { return }
        link.tell(["t": "companies", "offers": (mark.map { ["mark": $0] } ?? [:]) as JSONObject])
    }

    /// The person tapped the company `key`: `onAdded` hears what came of it. False while another tap waits: nothing happens then.
    @discardableResult
    public func add(_ key: String) -> Bool {
        lock.lock()
        if tapped != nil { lock.unlock(); return false }
        turn += 1
        let now = turn
        let seed = keys[key]?.seed ?? Crypto.newSeed()
        let shifted = keys[key]?.shifted == true || offers.contains { $0.key == key && $0.shifted }
        keys[key] = (seed, shifted)
        tapped = (key, now)
        lock.unlock()
        guard link.linked, let own = Crypto.fromB64url(paired.seed) else { over(now); return true }
        let pub = Crypto.b64url(Crypto.ed25519Public(seed: seed))
        var frame: JSONObject = ["t": "add", "company": key, "device": ["name": name, "pub": pub] as JSONObject,
                                 "sig": Crypto.b64url(Crypto.sign(seed: own, message: Crypto.utf8(Proofs.addText(company: key, pub: pub))))]
        if let mark = mark { frame["mark"] = mark }
        link.tell(frame)
        later(milliseconds: waitMs) { [weak self] in self?.over(now) }
        return true
    }

    /// The tap `turn` got no answer.
    private func over(_ turn: Int) {
        lock.lock()
        guard let tap = tapped, tap.turn == turn else { lock.unlock(); return }
        tapped = nil
        lock.unlock()
        onAdded(tap.key, .error(CompanyOffers.notAdded))
    }

    /// The link ended or went to another device: the person need not wait for an answer.
    private func ended() {
        lock.lock()
        let tap = tapped
        tapped = nil
        askedAt = nil
        lock.unlock()
        if let tap = tap { onAdded(tap.key, .error(CompanyOffers.notAdded)) }
    }

    private func heard(_ message: JSONObject) {
        switch Json.str(message, "t") {
        case "companies":
            let next = (message["offers"] as? [Any] ?? []).prefix(Offer.most).compactMap { Offer($0) } // a device from before names none
            lock.guarded { offers = next; askedAt = nil }
            onList()
        case "added":
            guard let key = Json.str(message, "company") else { return }
            lock.lock()
            guard let request = keys.removeValue(forKey: key) else { lock.unlock(); return }
            let inTime = tapped?.key == key
            if inTime { tapped = nil }
            lock.unlock()
            let added = read(message, key: key, seed: request.seed, shifted: request.shifted)
            if case .joined = added {} else if !inTime { return } // the person was told already; only a company that came late is news
            onAdded(key, added)
        default: break
        }
    }

    private func read(_ message: JSONObject, key: String, seed: Bytes, shifted: Bool) -> Added {
        if let grant = message["grant"] as? JSONObject {
            guard let company = Membership.of(grant, myPub: Crypto.b64url(Crypto.ed25519Public(seed: seed))), company.companyPub == key, !shifted || company.shifted,
                  let ref = (grant["phone"] as? JSONObject).flatMap({ Json.str($0, "deviceId") }), !ref.isEmpty else { return .error(CompanyOffers.notAdded) }
            let pcs = Membership.pcs(grant)
            if pcs.isEmpty { return .error(CompanyOffers.notAdded) }
            return .joined(Paired(relay: paired.relay, seed: Crypto.b64url(seed), deviceId: ref, pcs: pcs, company: company))
        }
        if message["ask"] as? Bool == true {
            let code = Json.str(message, "code") ?? Crypto.companyId(key, shifted: shifted)
            guard !code.isEmpty, Crypto.pairingCode(code), !shifted || Crypto.shiftedCompanyId(code),
                  !Crypto.shiftedCompanyId(code) || Crypto.matchesCompany(key, code: code) else { return .error(CompanyOffers.notAdded) }
            return .ask(code: code)
        }
        if message["off"] as? Bool == true { return .off(on: Offer.text(message["on"])) }
        return .error(Offer.text(message["error"]) == nil ? CompanyOffers.notAdded : String(Json.str(message, "error")!.prefix(200)))
    }
}

/// The companies deleted from this phone alone, under a key of their own in the keychain store.
public final class DeletedCompanies {
    public struct Row {
        public let company: String
        public let name: String
        public let icon: String?
        /// Who this phone's person is there: the name it asks to come back under.
        public let person: String?
        public let relay: String
        let seed: String
        let gone: JSONObject

        let shifted: Bool
        /// The Company ID its devices are found under.
        public var code: String { Crypto.companyId(company, shifted: shifted) }

        /// The same device comes back with its fresh key `pub`: its goodbye, and the old key's word on the new one.
        public func back(_ pub: String) -> JSONObject? {
            guard let old = Crypto.fromB64url(seed), let ref = Json.str(gone, "ref"), let key = Json.str(gone, "key"), let at = gone["at"] as? Double else { return nil }
            return ["gone": gone, "sig": Crypto.b64url(Crypto.sign(seed: old, message: Crypto.utf8(Proofs.backText(ref: ref, key: key, at: Int64(at), pub: pub))))]
        }
    }

    private static let storeKey = "deleted"
    private let store: StringStore

    public init(store: StringStore) { self.store = store }

    /// Offered again from now on; `gone`: the goodbye this phone signed (Leaving.gone).
    public func keep(_ paired: Paired, name: String, icon: String?, person: String?, gone: JSONObject) {
        guard let company = paired.company?.companyPub else { return }
        var row: JSONObject = ["company": company, "name": String(name.prefix(Offer.nameMax)), "relay": paired.relay, "seed": paired.seed, "gone": gone]
        if paired.company?.shifted == true { row["shifted"] = true }
        if let icon = Offer.picture(icon) { row["icon"] = icon }
        if let person = person { row["person"] = person }
        save(saved.filter { Json.str($0, "company") != company } + [row])
    }

    /// The company is on this phone again.
    public func forget(_ company: String) {
        let rows = saved
        let rest = rows.filter { Json.str($0, "company") != company }
        if rest.count != rows.count { save(rest) }
    }

    /// The newest first; one from more than a year ago goes, as the company's devices forget its goodbye then.
    public func rows(now: Int64 = Clock.nowMs()) -> [Row] {
        let all = saved
        let young = all.filter { row in (row["gone"] as? JSONObject)?["at"].flatMap { $0 as? Double }.map { now - Int64($0) <= Leaving.keepMs } ?? false }
        if young.count != all.count { save(young) }
        return young.reversed().compactMap { row in
            guard let company = Json.str(row, "company"), let name = Json.str(row, "name"), let relay = Json.str(row, "relay"), let seed = Json.str(row, "seed"),
                  let gone = row["gone"] as? JSONObject else { return nil }
            return Row(company: company, name: name, icon: Json.str(row, "icon"), person: Json.str(row, "person"), relay: relay, seed: seed, gone: gone, shifted: row["shifted"] as? Bool == true)
        }
    }

    private var saved: [JSONObject] { (store.get(DeletedCompanies.storeKey).flatMap { try? Json.parse($0) } as? [Any] ?? []).compactMap { $0 as? JSONObject } }
    private func save(_ rows: [JSONObject]) { store.put(DeletedCompanies.storeKey, rows.isEmpty ? nil : Json.write(rows as [Any])) }
}
