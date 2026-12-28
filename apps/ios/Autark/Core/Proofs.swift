// Owns: what proves membership in a company on this phone (identity-sync P5), byte for byte as the desktop's
// shared/company/proofs.ts and Android's relay/Proofs.java: the certificate – the company key's Ed25519 signature over
// "wf-cert-v1|C|device|user|K" –, whether a device's certificate proves a typed code (the Company ID of its company key, or the
// Personal ID of the user it answers for), the role text the pairing transcript covers ('company' or 'personal:<user>') and the
// sealed grant (AES-256-GCM under HKDF-SHA256(session key, transcript, "wf-pair-v2 grant"), counter 0, tag appended); and what proves
// that a person left on all their devices: a PC's signature over "wf-left-v1|user|keys|at|by". And the texts this phone signs with its
// own key: its goodbye (gone), a tap on a company its person has elsewhere (add), and coming back after a goodbye (back).
// Vectors: Tests/CoreTests/CompanyVectors.swift (the desktop's company-v1.json).
// Never: signs a certificate or a row (a phone holds no company key to sign with), stores anything, or decides trust beyond these checks.
import Foundation

public enum Proofs {
    public static let grantInfo = "wf-pair-v2 grant"

    /// A company certificate: device `device` of user `user` holds key `key` (all base64url raw Ed25519 keys).
    public struct Cert: Equatable {
        public let company: String
        public let device: Int
        public let user: Int
        public let key: String
        public let sig: String

        /// As it travels (and is stored).
        public var json: JSONObject { ["company": company, "device": device, "user": user, "key": key, "sig": sig] }
    }

    public static func certText(company: String, device: Int, user: Int, key: String) -> String {
        "wf-cert-v1|\(company)|\(device)|\(user)|\(key)"
    }

    /// The certificate when it is well-formed and its company key signed it (and, `key` given, it is for that key); else nil.
    public static func cert(_ value: Any?, key: String?) -> Cert? {
        guard let c = value as? JSONObject, let company = Json.str(c, "company"), let own = Json.str(c, "key"), let sig = Json.str(c, "sig"),
              b64(company, 43), b64(own, 43), b64(sig, 86) else { return nil }
        let device = n(c["device"]), user = n(c["user"])
        if device < 1 || user < 1 { return nil }
        if let key = key, own != key { return nil }
        let signed = signedBy(company, certText(company: company, device: device, user: user, key: own), sig)
        return signed ? Cert(company: company, device: device, user: user, key: own, sig: sig) : nil
    }

    /// The strict check every app makes alike (PersonKeys): both in their one spelling, and beside the library's yes the same rule
    /// as for My ID. So a certificate or a leave counts alike on every device.
    private static func signedBy(_ key: String, _ text: String, _ sig: String) -> Bool {
        guard let key = PersonKey(key), let sig = PersonSignature(sig) else { return false }
        return key.signed(text, sig)
    }

    /// A meeting-server find entry's certificate when it is for `pub`, signed by its company key and proves `code` – the Company
    /// ID of that key, or the Personal ID of the user `as` the device answers for; else nil (a device from before).
    static func proves(_ entry: JSONObject, pub: String?, code: String) -> Cert? {
        guard let pub = pub, let cert = cert(entry["cert"], key: pub) else { return nil }
        if Crypto.shiftedCompanyId(code), entry["as"] != nil || entry["chain"] != nil || entry["root"] != nil { return nil }
        if Crypto.matchesCompany(cert.company, code: code) { return cert }
        let answersFor = n(entry["as"])
        return answersFor > 0 && Crypto.personalId(cert.company, answersFor) == code ? cert : nil
    }

    /// True when `cert` proves `code` with the meaning the answering device named: 'company' (its Company ID) or 'personal' (the user's Personal ID).
    static func means(_ cert: Cert, code: String, kind: String?, user: Int) -> Bool {
        if kind == "company" { return Crypto.matchesCompany(cert.company, code: code) }
        return kind == "personal" && user > 0 && Crypto.personalId(cert.company, user) == code
    }

    /// The role the pairing transcript covers: what the code meant (both people confirm it with the 4 digits).
    public static func role(kind: String, user: Int) -> String { kind == "company" ? "company" : "personal:\(user)" }

    // MARK: a person's leave

    static let leaveKeysMax = 64

    /// What a leave signs: user `user` left at `at` (epoch ms), with these device keys; `by` is the signing PC's key.
    public static func leaveText(user: String, keys: [String], at: Int64, by: String) -> String {
        "wf-left-v1|\(user)|\(keys.joined(separator: ","))|\(at)|\(by)"
    }

    /// True when `value` is a well-formed leave {user, keys, at, by, sig} that one of the PC keys `pins` signed and that names this
    /// phone's own key `own`: then this phone's person left the company, whoever carries the word.
    public static func leaves(_ value: Any?, own: String, pins: [String]) -> Bool {
        guard let leave = value as? JSONObject, let user = Json.str(leave, "user"), (1...128).contains(user.utf16.count), !user.contains("|"), !user.contains(","),
              let list = leave["keys"] as? [Any], (1...leaveKeysMax).contains(list.count), let at = leave["at"] as? Double, at == at.rounded(),
              at >= 0, at <= 9_007_199_254_740_991, let by = Json.str(leave, "by"), let sig = Json.str(leave, "sig"), b64(by, 43), b64(sig, 86) else { return false }
        let keys = list.compactMap { $0 as? String }
        guard keys.count == list.count, keys.allSatisfy({ b64($0, 43) }), keys.contains(own), pins.contains(by) else { return false }
        return signedBy(by, leaveText(user: user, keys: keys, at: Int64(at), by: by), sig)
    }

    // MARK: this phone's own goodbye, the tap on an offer, coming back

    /// Signed by the key that goes: the device of row `ref` with `key` went at `at` (epoch ms).
    public static func goneText(ref: String, key: String, at: Int64) -> String { "wf-gone-v1|\(ref)|\(key)|\(at)" }

    /// Signed by the key of the link it goes over: this phone joins `company` with its fresh key `pub`.
    public static func addText(company: String, pub: String) -> String { "wf-add-v1|\(company)|\(pub)" }

    /// Signed by the key that went: the same device comes back with its fresh key `pub`.
    public static func backText(ref: String, key: String, at: Int64, pub: String) -> String { "wf-back-v1|\(ref)|\(key)|\(at)|\(pub)" }

    // MARK: the sealed grant

    static func grantKey(sessionKey: Bytes, transcript: Bytes) -> Bytes { Crypto.hkdf(ikm: sessionKey, salt: transcript, info: grantInfo, length: 32) }

    /// The grant's JSON text sealed under the pairing's session key (one message per key: counter 0), base64url.
    public static func sealGrant(sessionKey: Bytes, transcript: Bytes, json: String) -> String {
        Crypto.b64url((try? Crypto.seal(key: grantKey(sessionKey: sessionKey, transcript: transcript), counter: 0, plain: Crypto.utf8(json))) ?? [])
    }

    /// The grant's JSON text, or nil when it does not open with this session.
    public static func openGrantText(sessionKey: Bytes, transcript: Bytes, sealed: Any?) -> String? {
        guard let text = sealed as? String, text.count <= 400_000, let raw = Crypto.fromB64url(text),
              let plain = Crypto.open(key: grantKey(sessionKey: sessionKey, transcript: transcript), counter: 0, sealed: raw) else { return nil }
        return Crypto.string(plain)
    }

    /// The opened grant, or nil when it does not open with this session or is no JSON object.
    public static func openGrant(sessionKey: Bytes, transcript: Bytes, sealed: Any?) -> JSONObject? {
        openGrantText(sessionKey: sessionKey, transcript: transcript, sealed: sealed).flatMap { try? Json.object($0) }
    }

    /// A whole number 1 … 10^9 from JSON, else 0.
    static func n(_ value: Any?) -> Int {
        let number: Double
        if let double = value as? Double { number = double } else if let int = value as? Int { number = Double(int) } else { return 0 }
        return number == number.rounded() && number >= 1 && number < 1e9 ? Int(number) : 0
    }

    /// `text` is exactly `length` base64url characters (a raw key: 43, a signature: 86).
    private static func b64(_ text: String, _ length: Int) -> Bool {
        text.utf8.count == length && text.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 90) || ($0 >= 97 && $0 <= 122) || $0 == 45 || $0 == 95 }
    }
}
