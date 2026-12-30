// Owns: what this phone keeps of its company (identity-sync P5), from the sealed grant of its pairing or from a device's
// {t:'enrolled'} answer (a phone paired before re-enrols once, Enrol) – the same fields either way: its certificate and its signed
// list row (the row goes in every hello, PeerChannel, so a device that has not heard of this phone takes it), the company key's
// public half, the company's name and Company ID, its numbers (user, device) and the company's private key (pkcs8 as the grant
// carries it; every device holds it, nothing uses it on a phone yet – kept next to the device seed in the keychain, Companies),
// and pcs(): the company's PCs – the devices of kind 'pc' not removed – as the phone's pins. Checked before kept: the
// certificate is for this phone's key, signed by the company key the grant names, `me` matches it, and the row is this phone's.
// Ported from relay/Membership.java.
// Never: keeps a grant that fails these checks, or puts the private key into json.
import Foundation

public struct Membership: Equatable {
    public let companyPub: String
    public let companyName: String
    public let companyId: String
    let shifted: Bool
    public let user: Int
    public let device: Int
    public let cert: Proofs.Cert
    /// This phone's signed list row as the accepting device signed it (sent unchanged in the hello).
    public let rowText: String
    /// The company's private key (pkcs8, as the grant carries it), or nil.
    public let privateKey: String?

    /// The row as JSON (the hello's `rows: [row]`).
    public var row: JSONObject { (try? Json.object(rowText)) ?? [:] }

    init(cert: Proofs.Cert, name: String, row: JSONObject, privateKey: String?, shifted: Bool = false) {
        self.companyPub = cert.company
        self.companyName = name
        self.shifted = shifted
        self.companyId = Crypto.companyId(cert.company, shifted: shifted)
        self.user = cert.user
        self.device = cert.device
        self.cert = cert
        self.rowText = Json.write(row)
        self.privateKey = privateKey
    }

    /// What a grant (or an enrolment answer: the same fields) gives the phone with key `myPub`, or nil when it does not check out.
    public static func of(_ grant: JSONObject?, myPub: String) -> Membership? {
        guard let grant = grant, let company = grant["company"] as? JSONObject, let key = company["key"] as? JSONObject, let pub = Json.str(key, "pub"),
              let cert = Proofs.cert(grant["cert"], key: myPub), cert.company == pub, let me = grant["me"] as? JSONObject,
              let row = grant["row"] as? JSONObject, mine(row, myPub) else { return nil }
        if Proofs.n(me["user"]) != cert.user || Proofs.n(me["device"]) != cert.device { return nil }
        guard key["shifted"] == nil || key["shifted"] as? Bool == true else { return nil }
        let pkcs8 = Json.str(key, "pkcs8")
        return Membership(cert: cert, name: label(Json.str(company, "name")), row: row,
                          privateKey: pkcs8.flatMap { $0.isEmpty || $0.count > 512 ? nil : $0 }, shifted: key["shifted"] as? Bool == true)
    }

    /// The company's PCs in a grant or enrolment answer (devices of kind 'pc' whose key no removal names), at most 16.
    public static func pcs(_ grant: JSONObject?) -> [Pc] {
        var out = [Pc]()
        guard let grant = grant, let devices = grant["devices"] as? [Any] else { return out }
        let removed = Set((grant["removed"] as? [Any] ?? []).compactMap { ($0 as? JSONObject).flatMap { Json.str($0, "key") } })
        for item in devices {
            guard out.count < 16, let device = item as? JSONObject, let key = Json.str(device, "key"), device["kind"] as? String == "pc",
                  !removed.contains(key), let raw = Crypto.fromB64url(key), raw.count == 32 else { continue }
            let fp = Crypto.fingerprint(raw)
            if out.contains(where: { $0.fingerprint == fp }) { continue }
            let name = label(Json.str(device, "name"))
            out.append(Pc(fingerprint: fp, publicKey: key, name: name.isEmpty ? nil : name, deviceId: Json.str(device, "ref"),
                          addresses: PhonePairing.addressesOf(device["addresses"])))
        }
        return out
    }

    /// As stored next to the pairing (never the private key): {pub, name, id, cert, row}.
    public var json: JSONObject {
        var saved: JSONObject = ["pub": companyPub, "name": companyName, "id": companyId, "cert": cert.json, "row": row]
        if shifted { saved["shifted"] = true }
        return saved
    }

    /// Read back from json and the private key kept next to the seed; nil when it does not read (the phone then re-enrols).
    public static func read(_ stored: Any?, privateKey: String?) -> Membership? {
        guard let saved = stored as? JSONObject, let cert = Proofs.cert(saved["cert"], key: nil), let row = saved["row"] as? JSONObject,
              cert.company == Json.str(saved, "pub"), mine(row, cert.key) else { return nil }
        guard saved["shifted"] == nil || saved["shifted"] as? Bool == true else { return nil }
        let member = Membership(cert: cert, name: label(Json.str(saved, "name")), row: row,
                                privateKey: privateKey.flatMap { $0.isEmpty ? nil : $0 }, shifted: saved["shifted"] as? Bool == true)
        if member.shifted || Crypto.shiftedCompanyId(Json.str(saved, "id") ?? "") {
            guard Json.str(saved, "id") == member.companyId else { return nil }
        }
        return member
    }

    /// "Joining" texts and the company list: the company's name, or "" when it gave none (control characters out, ≤ 80 characters).
    static func label(_ name: String?) -> String {
        let spaced = String(String.UnicodeScalarView((name ?? "").unicodeScalars.map { $0.value < 0x20 || ($0.value >= 0x7f && $0.value < 0xa0) ? " " : $0 }))
        let clean = spaced.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return clean.count > 80 ? String(clean.prefix(80)).trimmingCharacters(in: .whitespaces) : clean
    }

    /// True when `row` is a list row of the device with key `pub`.
    private static func mine(_ row: JSONObject, _ pub: String) -> Bool {
        guard let device = row["device"] as? JSONObject else { return false }
        return Json.str(device, "key") == pub && row["sig"] is String && row["by"] is String
    }
}
