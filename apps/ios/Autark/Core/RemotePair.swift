// Owns: this phone's side of a pairing request (identity-sync P5: "Enter a code" – a Company ID or My ID), byte for byte as
// apps/desktop/src/runtime/remote/join.ts and shared/link/sas.ts: remote1 (v 2) with the phone's own key, an X25519 key and the
// code; the device that answers must be the one found under the code and its certificate must prove the code with the meaning it
// names (Proofs: 'company' – its company key's Company ID – or 'personal' – that user's Personal ID); the transcript covers that role
// ('company' or 'personal:<user>'); remote2 with the phone's nonce and signature, the other device's nonce and signature, the 4-digit
// code both screens show; then remote3 waits until a person accepts on a device of the company – the accepted answer carries the
// grant (a long one in pieces) sealed under the session key (Membership: certificate, row, company, its PCs). identity-sync P8: no token – the link names
// the phone. Ported from relay/RemotePair.java.
// Never: trusts a device whose certificate does not prove the code, an acceptance without the session key's MAC, or a grant that does
// not open with that key or is not for this phone.
import Foundation

public final class RemotePair {
    /// One sealed request step to the device found and its opened reply.
    public typealias Transport = (_ body: JSONObject, _ timeoutMs: Int) throws -> JSONObject

    /// The pairing protocol (remote1 `v`): 2 since P5 (apps/desktop/src/runtime/remote/requests.ts PAIR_PROTOCOL).
    public static let protocolVersion = 2
    private static let stepMs = 20_000
    private static let waitMs = 70_000
    /// A long grant comes in pieces (requests.ts GRANT_PART, 11,000 characters); openGrant takes 400,000 characters.
    private static let partsMax = 37
    /// One piece is asked for this often; past its burst the meeting server lets one request through every 2 s.
    private static let partTries = 4
    var partPause: TimeInterval = 2.5

    /// What the phone shows while a person compares the code on a device of the company.
    public final class Asked {
        public let code: String
        public let pcName: String
        public let pcDeviceId: String?
        /// 'company' (a Company ID) or 'personal' (a My ID: `user`'s); `company` and `person` as the other device named them ("" if none).
        public let kind: String
        public let user: Int
        public let company: String
        public let person: String
        let session: String
        let key: Bytes
        let transcript: Bytes

        init(code: String, pc: JSONObject, kind: String, user: Int, company: String, person: String, session: String, key: Bytes, transcript: Bytes) {
            self.code = code
            let name = Membership.label(Json.str(pc, "name"))
            self.pcName = name.isEmpty ? "Device" : name
            self.pcDeviceId = Json.str(pc, "id")
            self.kind = kind; self.user = user; self.company = company; self.person = person
            self.session = session; self.key = key; self.transcript = transcript
        }

        /// "Joining Teydra Lab as Ana's device" (a My ID, or a Company ID with the person this phone named) or "Joining Teydra Lab as a new person".
        public var joining: String {
            let into = "Joining " + (company.isEmpty ? "the company" : company)
            if !person.isEmpty { return into + " as \(person)'s device" }
            return into + (kind == "personal" ? " as a device of person \(user)" : " as a new person")
        }
    }

    /// The accepted answer: the phone's id at the company, what it keeps of its company and the company's PCs.
    public struct Accepted {
        public let deviceId: String
        public let company: Membership
        public let pcs: [Pc]
    }

    private let transport: Transport
    private let seed: Bytes
    private let have: [String]
    private let mark: String?
    private let back: JSONObject?
    private let person: String
    let info: JSONObject
    private let lock = NSLock()
    /// What cancel() takes back: known from remote1's answer on, nil again once the other device was told.
    private var open: (session: String, key: Bytes)?

    /// `deviceId` "dev_…" and `name` (≤ 60 UTF-16 units) as the company will store them; `seed` the phone's Ed25519 key; `have`: the
    /// keys of the companies this phone holds already, `mark`: its device mark, `back`: its goodbye from before (AboutPhone);
    /// `person`: who joins with a Company ID, someone who is in that company already (without it the device there cannot accept).
    public init(transport: @escaping Transport, seed: Bytes, deviceId: String, name: String?, have: [String] = [], mark: String? = nil, back: JSONObject? = nil, person: String? = nil) {
        self.transport = transport
        self.seed = seed
        self.have = have
        self.mark = mark
        self.back = back
        self.person = Membership.label(person)
        var label = ""
        var units = 0
        for scalar in (name ?? "").unicodeScalars {
            let clean: Unicode.Scalar = (scalar.value < 0x20 || scalar.value == 0x7f) ? " " : scalar
            let width = clean.value > 0xffff ? 2 : 1
            if units + width > 60 { break }
            label.unicodeScalars.append(clean)
            units += width
        }
        label = label.trimmingCharacters(in: .whitespaces)
        self.info = ["id": deviceId, "name": label.isEmpty ? "iPhone" : label, "kind": "phone",
                     "pub": Crypto.b64url(Crypto.ed25519Public(seed: seed)), "addresses": [Any]()]
    }

    /// A new device id a device of the company accepts (dev_ + 20 base-36 characters).
    public static func newDeviceId() -> String {
        let digits = Array("0123456789abcdefghijklmnopqrstuvwxyz")
        var out = "dev_"
        for b in Crypto.random(20) { out.append(digits[Int(b) % 36]) }
        return out
    }

    /// remote1 and remote2: the code both screens show. `found`: the device found under `code` (its key, its certificate's company key).
    public func ask(code: String, found: RelayLink.Found) throws -> Asked {
        let eph = Crypto.x25519Pair()
        let first = try step(["kind": "remote1", "v": RemotePair.protocolVersion, "device": info, "eph": Crypto.b64url(eph.pub), "code": code] as JSONObject, RemotePair.stepMs)
        let kind = Json.str(first, "kind") ?? ""
        let user = Proofs.n(first["user"])
        guard let pc = first["device"] as? JSONObject, let session = Json.str(first, "session"), let commit = Json.str(first, "commit"),
              let ephA = RemotePair.bytes(Json.str(first, "eph"), 32), kind == "company" || (kind == "personal" && user > 0) else {
            throw AutarkError("Update Autark on the other device.")
        }
        let pcPubText = Json.str(pc, "pub") ?? ""
        guard let pcPub = RemotePair.bytes(pcPubText, 32), let cert = Proofs.cert(first["cert"], key: pcPubText),
              pcPub == found.publicKey, cert.company == found.cert?.company, Proofs.means(cert, code: code, kind: kind, user: user) else {
            throw AutarkError("A different device answered than the one found under this code.")
        }
        let t = RemotePair.transcript(a: pc, b: info, ephA: ephA, ephB: eph.pub, commit: commit, role: Proofs.role(kind: kind, user: user))
        let key = Crypto.hkdf(ikm: try Crypto.x25519(secret: eph.secret, peerPublic: ephA), salt: t, info: "wf-remote-v1 key", length: 32)
        lock.lock(); open = (session: session, key: key); lock.unlock()
        let nb = Crypto.random(16)
        var proof: JSONObject = ["kind": "remote2", "session": session, "nb": Crypto.b64url(nb), "sig": Crypto.b64url(Crypto.sign(seed: seed, message: RemotePair.signed("B", t)))]
        if back != nil { proof["back"] = true } // the device asks its person once it has read the goodbye (remote3's about)
        if kind == "company", !person.isEmpty {
            proof["name"] = person
            proof["new"] = false
            proof["mac"] = RemotePair.mac(key: key, label: "remote-name", parts: [session, person, false])
        }
        let second = try step(proof, RemotePair.stepMs)
        guard let na = RemotePair.bytes(Json.str(second, "na"), 16), let sig = Json.str(second, "sig"),
              RemotePair.commitment(ephA: ephA, ephB: eph.pub, na: na) == commit,
              Crypto.verify(publicKey: pcPub, message: RemotePair.signed("A", t), signature: Crypto.fromB64url(sig)) else {
            throw AutarkError("The other device could not prove its identity – or one of the two runs an older Autark: update both.")
        }
        return Asked(code: RemotePair.code(t: t, na: na, nb: nb), pc: pc, kind: kind, user: user, company: Membership.label(Json.str(first, "company")),
                     person: kind == "personal" ? Membership.label(Json.str(first, "person")) : person, session: session, key: key, transcript: t)
    }

    /// remote3 until a person decides on a device of the company (each wait ≤ 55 s there); accepted: the grant, opened and checked.
    public func awaitAccept(_ asked: Asked, cancelled: () -> Bool) throws -> Accepted {
        var wait: JSONObject = ["kind": "remote3", "session": asked.session, "parts": true, "mac": RemotePair.mac(key: asked.key, label: "remote-wait", parts: [asked.session])]
        if let about = AboutPhone.seal(sessionKey: asked.key, transcript: asked.transcript, have: have, mark: mark, back: back) { wait["about"] = about }
        while !cancelled() {
            let reply = try step(wait, RemotePair.waitMs)
            let status = Json.str(reply, "status")
            if status == "pending" { continue }
            if status == "declined" { throw AutarkError(Json.str(reply, "reason") ?? "The other device declined.") }
            if status != "accepted" { throw AutarkError("Nobody accepted it in time.") }
            guard let device = reply["device"] as? JSONObject, let given = Json.str(reply, "mac"),
                  Crypto.constantEquals(Crypto.utf8(RemotePair.mac(key: asked.key, label: "remote-accept", parts: [device, Crypto.b64url(asked.transcript)])), Crypto.utf8(given)) else {
                throw AutarkError("The other device could not prove its identity.")
            }
            let sealed: Any? = reply["parts"] == nil ? reply["grant"] : try collect(asked, parts: Proofs.n(reply["parts"]), cancelled: cancelled)
            guard let grant = Proofs.openGrant(sessionKey: asked.key, transcript: asked.transcript, sealed: sealed) else {
                throw AutarkError("The answer did not open with this request's key – update Autark on both devices.")
            }
            guard let company = Membership.of(grant, myPub: Crypto.b64url(Crypto.ed25519Public(seed: seed))) else {
                throw AutarkError("The company's answer is not for this phone – update Autark on both devices.")
            }
            guard let deviceId = (grant["phone"] as? JSONObject).flatMap({ Json.str($0, "deviceId") }) else { throw AutarkError("Update Autark on the other device.") }
            return Accepted(deviceId: deviceId, company: company, pcs: Membership.pcs(grant))
        }
        cancel()
        throw AutarkError("Cancelled.")
    }

    /// The sealed grant from its pieces (remote3 with `part`, MAC'd); only the whole opens. A piece that fails is asked for again.
    private func collect(_ asked: Asked, parts: Int, cancelled: () -> Bool) throws -> String {
        guard parts >= 1, parts <= RemotePair.partsMax else { throw AutarkError("The other device's answer is too long for this app – update Autark on both devices.") }
        let incomplete = AutarkError("The other device accepted, but its answer did not arrive completely. Try again.")
        var sealed = ""
        var part = 0
        var tries = 0
        while part < parts {
            if cancelled() { cancel(); throw AutarkError("Cancelled.") }
            let body: JSONObject = ["kind": "remote3", "session": asked.session, "part": part, "mac": RemotePair.mac(key: asked.key, label: "remote-part", parts: [asked.session, part])]
            if let reply = try? step(body, RemotePair.stepMs) {
                // anything else, another piece than the asked one too: the request ended there
                guard Json.str(reply, "status") == "part", Json.num(reply, "part", -1) == part, let piece = Json.str(reply, "grant"), !piece.isEmpty else { throw incomplete }
                sealed += piece
                part += 1
                tries = 0
                continue
            }
            tries += 1
            if tries >= RemotePair.partTries { throw incomplete }
            Thread.sleep(forTimeInterval: partPause)
        }
        return sealed
    }

    /// A request the other device still holds open: cancel() has not reached it.
    var untold: Bool { lock.lock(); defer { lock.unlock() }; return open != nil }

    /// Tells the other device this request ends, once (≤ 3 s); one that did not arrive can be sent again. Whoever comes second waits until that is done.
    public func cancel() {
        lock.lock(); defer { lock.unlock() }
        guard let asked = open else { return } // nothing a person there could accept
        let told = try? transport(["kind": "remoteCancel", "session": asked.session, "mac": RemotePair.mac(key: asked.key, label: "remote-cancel", parts: [asked.session])] as JSONObject, 3_000)
        if told != nil { open = nil }
    }

    private func step(_ body: JSONObject, _ timeoutMs: Int) throws -> JSONObject {
        let reply = try transport(body, timeoutMs)
        if reply["ok"] as? Bool == true { return reply }
        if let error = reply["error"] as? JSONObject, let message = Json.str(error, "message") { throw AutarkError(String(message.prefix(300))) }
        throw AutarkError("The other device refused the request.")
    }

    static func bytes(_ b64: String?, _ length: Int) -> Bytes? {
        guard let b64 = b64, b64.count <= 100, let out = Crypto.fromB64url(b64), out.count == length else { return nil }
        return out
    }

    // MARK: the desktop's shared/link/sas.ts, exactly

    /// sha256 over length-prefixed parts ("<length>:" + bytes each).
    static func hash(_ parts: [Bytes]) -> Bytes {
        var data = Bytes()
        for part in parts {
            data.append(contentsOf: Bytes("\(part.count):".utf8))
            data.append(contentsOf: part)
        }
        return Crypto.sha256(data)
    }

    static func commitment(ephA: Bytes, ephB: Bytes, na: Bytes) -> String {
        Crypto.b64url(hash([Crypto.utf8("wf-remote-v1 commit"), ephA, ephB, na]))
    }

    static func transcript(a: JSONObject, b: JSONObject, ephA: Bytes, ephB: Bytes, commit: String, role: String) -> Bytes {
        hash([Crypto.utf8("wf-remote-v1 transcript"), Crypto.utf8(stable(a)), Crypto.utf8(stable(b)), ephA, ephB, Crypto.utf8(commit), Crypto.utf8(role)])
    }

    static func code(t: Bytes, na: Bytes, nb: Bytes) -> String {
        let h = hash([Crypto.utf8("wf-remote-v1 code"), t, na, nb])
        let value = (UInt64(h[0]) << 24) | (UInt64(h[1]) << 16) | (UInt64(h[2]) << 8) | UInt64(h[3])
        var text = String(value % 10_000)
        while text.count < 4 { text = "0" + text }
        return text
    }

    static func signed(_ side: String, _ t: Bytes) -> Bytes { Crypto.utf8("wf-remote-v1 \(side)|") + t }

    static func mac(key: Bytes, label: String, parts: [Any]) -> String {
        var text = "wf-pair-v1|\(label)|"
        for (i, part) in parts.enumerated() {
            if i > 0 { text += "|" }
            text += stable(part)
        }
        return Crypto.b64url(Crypto.hmacSHA256(key: key, data: Crypto.utf8(text)))
    }

    /// pair-proof.ts stable(): sorted keys, JSON.stringify for every leaf.
    static func stable(_ value: Any?) -> String {
        var out = ""
        stable(&out, value)
        return out
    }

    private static func stable(_ out: inout String, _ value: Any?) {
        if let map = value as? JSONObject {
            out += "{"
            var first = true
            for key in Json.sortedKeys(Array(map.keys)) {
                if !first { out += "," }
                first = false
                quote(&out, key)
                out += ":"
                stable(&out, map[key] ?? nil)
            }
            out += "}"
        } else if let list = value as? [Any] {
            out += "["
            for (i, item) in list.enumerated() {
                if i > 0 { out += "," }
                stable(&out, item)
            }
            out += "]"
        } else if let text = value as? String {
            quote(&out, text)
        } else {
            out += Json.write(value)
        }
    }

    /// JSON.stringify of a string (ES2019 well-formed: lone surrogates escaped).
    private static func quote(_ out: inout String, _ text: String) {
        out += "\""
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default:
                if scalar.value < 0x20 { out += "\\u" + Json.hex4(UInt16(scalar.value)) } else { out.unicodeScalars.append(scalar) }
            }
        }
        out += "\""
    }
}
