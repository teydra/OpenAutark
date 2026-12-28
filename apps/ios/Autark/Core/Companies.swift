// Owns: the companies this phone is paired with – one record per company {id, name, avatar, person, logo, port, relay, seed, deviceId, pcs, company?,
// companyKey?} plus the current one; identity-sync P5: `company` is what the grant or a re-enrolment gave (Membership: certificate,
// row, company key's public half, name, Company ID) and `companyKey` the company's private key, kept next to the device seed and
// exactly like it (the keychain); one fixed local port per company (47920, 47921, …, never reused) so each company has its own origin
// (and its own web storage); a new pairing of the same company replaces that company's record (its name and logo stay, the person's
// name and picture do not: another person may have paired it, 24.12.2026): the same company key, or, for a record from before companies had a key, a PC of it that answered this pairing and proved its key (never one the grant only lists); the list the page shows ({id, name, avatar?, person?, logo?, current, pc?} – the company's own name when the page gave none; never a key).
// identity-sync P8: a phone has no token – the link names it; an old record's token goes at the next save. Ported from Companies.java
// (without the 0.3.x migration, which has no iOS counterpart). The records live in a string store: the keychain in the app, a
// dictionary in the host tests.
// Never: depends on a platform framework, connects, or deletes web storage.
import Foundation

/// A string store (the keychain in the app, a dictionary in tests); put(key, nil) removes the key.
public protocol StringStore: AnyObject {
    func get(_ key: String) -> String?
    func put(_ key: String, _ value: String?)
}

public final class MemoryStore: StringStore {
    private var values = [String: String]()
    public init() {}
    public func get(_ key: String) -> String? { values[key] }
    public func put(_ key: String, _ value: String?) { values[key] = value }
}

public final class Companies {
    public static let firstPort = 47920
    public static let avatarLimit = 16 * 1024

    private let store: StringStore
    private var list = [JSONObject]()
    private var current: String?
    private var next = 1

    public init(store: StringStore) {
        self.store = store
        if let saved = store.get("list"), let rows = (try? Json.parse(saved)) as? [Any] {
            for row in rows { if var map = row as? JSONObject, Json.str(map, "id") != nil { map["token"] = nil; list.append(map) } }
        }
        current = store.get("current")
        next = Int(store.get("next") ?? "") ?? (list.count + 1)
        if byId(current) == nil { current = list.first.flatMap { Json.str($0, "id") } }
    }

    public var currentId: String? { current }

    /// The current company's pairing, or nil when the phone is paired with none.
    public var currentPaired: Paired? { pairing(current) }

    /// One company's pairing, also one that is not in front.
    public func pairing(_ id: String?) -> Paired? { Companies.paired(byId(id)) }

    public var ids: [String] { list.compactMap { Json.str($0, "id") } }

    /// The public keys of the companies this phone holds (a pairing says them; one from before P5 has none).
    public var keys: [String] { list.compactMap { Companies.paired($0)?.company?.companyPub } }

    /// The current company's local port (its own origin).
    public var port: Int { port(of: current) }

    public func port(of id: String?) -> Int { byId(id).map { Json.num($0, "port", Companies.firstPort) } ?? Companies.firstPort }

    /// The local ports of every company still paired (their origins' storage is never wiped).
    public var ports: [Int] { list.map { Json.num($0, "port", Companies.firstPort) } }

    public var count: Int { list.count }

    /// A finished pairing: the same company gets the new keys (same id, port, name and logo; the person's name and picture come
    /// from the new page), else a new one; returns its id. It becomes current, unless `show` is off and another one is. The company key decides; only a record without one goes by the PC that answered (`by`).
    @discardableResult
    public func add(_ paired: Paired, show: Bool = true) -> String {
        let before = current
        var same: Int?
        if let key = paired.company?.companyPub { same = list.firstIndex { Companies.paired($0)?.company?.companyPub == key } }
        if same == nil, let by = paired.by { same = list.firstIndex { Companies.paired($0)?.company == nil && pcs($0).contains { $0.fingerprint == by } } }
        if let index = same {
            let old = list[index]
            var updated = record(id: Json.str(old, "id")!, port: Json.num(old, "port", Companies.firstPort), paired: paired)
            updated["name"] = old["name"]
            updated["logo"] = old["logo"]
            list[index] = updated
            current = Json.str(old, "id")
        } else {
            let n = max(next, 1)
            next = n + 1
            current = "c\(n)"
            list.append(record(id: "c\(n)", port: Companies.firstPort + n - 1, paired: paired))
        }
        let added = current!
        if !show, byId(before) != nil { current = before }
        save()
        return added
    }

    /// The company with the public key `key`, or nil when this phone does not hold it.
    public func id(company key: String) -> String? { list.first { Companies.paired($0)?.company?.companyPub == key }.flatMap { Json.str($0, "id") } }

    /// What the page last said of a company: its name (its own, when the page gave none) and its small logo.
    public func card(_ id: String) -> (name: String?, logo: String?) {
        guard let row = byId(id) else { return (nil, nil) }
        let name = Json.str(row, "name").flatMap { $0.isEmpty ? nil : $0 } ?? Companies.paired(row)?.company?.companyName
        return (name, Json.str(row, "logo"))
    }

    /// The person's name in the company `id`, else in any other company here.
    public func person(_ id: String?) -> String? {
        let own = list.filter { Json.str($0, "id") == id }
        return (own + list).lazy.compactMap { Companies.personIn($0) }.first
    }

    /// The names this phone has in its companies, each once.
    public var people: [String] {
        var out = [String]()
        for name in list.compactMap({ Companies.personIn($0) }) where !out.contains(name) { out.append(name) }
        return out
    }

    /// As the company's page gave it, which follows a rename, else as the pairing got it.
    private static func personIn(_ row: JSONObject) -> String? {
        let card = Membership.label(Json.str(row, "person"))
        if !card.isEmpty { return card }
        let kept = Membership.label((paired(row)?.company?.row["user"] as? JSONObject).flatMap { Json.str($0, "name") })
        return kept.isEmpty ? nil : kept
    }

    @discardableResult
    public func setCurrent(_ id: String) -> Bool {
        if byId(id) == nil { return false }
        current = id
        save()
        return true
    }

    /// The PC list grew or changed (phoneUse.attach); `id` is the company whose connection reported it.
    public func setPcs(company id: String, _ pcs: [Pc]) {
        guard let index = list.firstIndex(where: { Json.str($0, "id") == id }), !pcs.isEmpty, let row = Companies.paired(list[index]) else { return }
        list[index]["pcs"] = try? Json.parse(row.withPcs(pcs).pcsJson)
        save()
    }

    /// A re-enrolment gave the company `id` its certificate, row and company, and its PCs as pins (Enrol).
    public func setCompany(company id: String, _ paired: Paired) {
        guard let index = list.firstIndex(where: { Json.str($0, "id") == id }), let company = paired.company,
              Json.str(list[index], "seed") == paired.seed else { return }
        Companies.put(&list[index], company)
        if !paired.pcs.isEmpty { list[index]["pcs"] = try? Json.parse(paired.pcsJson) }
        save()
    }

    /// The current page supplies its company and person, each with a small local picture.
    public func setCard(name: String?, avatar: String?, person: String? = nil, logo: String? = nil) {
        guard let id = current, let index = list.firstIndex(where: { Json.str($0, "id") == id }) else { return }
        for (field, value) in [("name", name), ("person", person)] {
            list[index][field] = String((value ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        }
        for (field, value) in [("avatar", avatar), ("logo", logo)] {
            if let image = value, image.hasPrefix("data:image/"), image.utf16.count <= Companies.avatarLimit {
                list[index][field] = image
            } else { list[index][field] = NSNull() }
        }
        save()
    }

    /// Removes one company; the first remaining one becomes current. Returns the new current id or nil.
    @discardableResult
    public func remove(_ id: String?) -> String? {
        if let index = list.firstIndex(where: { Json.str($0, "id") == id }) { list.remove(at: index) }
        if id != nil && id == current { current = list.first.flatMap { Json.str($0, "id") } }
        save()
        return current
    }

    /// What the page shows: [{id, name, avatar?, person?, logo?, current, pc?}] – pc (the device the page is on) only on the current one.
    public func listJson(pcName: String?) -> String {
        var out = [Any]()
        for row in list {
            guard let id = Json.str(row, "id") else { continue }
            var name = Json.str(row, "name") ?? ""
            let own = (row["company"] as? JSONObject).flatMap { Json.str($0, "name") } ?? ""
            let rowPcs = pcs(row)
            if name.isEmpty { name = !own.isEmpty ? own : (rowPcs.isEmpty ? "Company" : rowPcs[0].name) }
            var item: JSONObject = ["id": id, "name": name]
            for field in ["avatar", "person", "logo"] { item[field] = row[field] as? String }
            item["current"] = id == current
            if id == current, let pcName = pcName, !pcName.isEmpty { item["pc"] = pcName }
            out.append(item)
        }
        return Json.write(out)
    }

    private func record(id: String, port: Int, paired: Paired) -> JSONObject {
        var row: JSONObject = ["id": id, "name": "", "port": port, "relay": paired.relay, "seed": paired.seed, "deviceId": paired.deviceId,
                               "pcs": (try? Json.parse(paired.pcsJson)) ?? [Any]()]
        if let company = paired.company { Companies.put(&row, company) }
        return row
    }

    /// P5: what the phone keeps of its company – the private key next to the seed, the rest (no key) under "company".
    private static func put(_ row: inout JSONObject, _ company: Membership) {
        row["company"] = try? Json.parse(Json.write(company.json))
        row["companyKey"] = company.privateKey ?? NSNull()
    }

    private func byId(_ id: String?) -> JSONObject? {
        guard let id = id else { return nil }
        return list.first { Json.str($0, "id") == id }
    }

    private func pcs(_ row: JSONObject) -> [Pc] { Paired.pcsOf(row["pcs"]) }

    /// The pairing a kept record holds (Leaving keeps its own in the same fields).
    static func paired(_ row: JSONObject?) -> Paired? {
        guard let row = row, let seed = Json.str(row, "seed"), !seed.isEmpty else { return nil }
        let pinned = Paired.pcsOf(row["pcs"])
        if pinned.isEmpty { return nil }
        return Paired(relay: Json.str(row, "relay") ?? ConnectionAddress.defaultRelay, seed: seed, deviceId: Json.str(row, "deviceId") ?? "",
                      pcs: pinned, company: Membership.read(row["company"], privateKey: Json.str(row, "companyKey")))
    }

    private func save() {
        store.put("list", Json.write(list as [Any]))
        store.put("current", current)
        store.put("next", String(next))
    }
}
