// Owns: this phone's side of a pairing request (identity-sync P5: "Enter a code" – a Company ID or My ID), byte for byte as
// apps/desktop/src/runtime/remote/join.ts and shared/link/sas.ts: remote1 (v 2) with the phone's own key, an X25519 key and the
// code; the device that answers must be the one found under the code and its certificate must prove the code with the meaning it
// names (Proofs: 'company' – its company key's Company ID – or 'personal' – that user's Personal ID); the transcript covers that role
// ('company' or 'personal:<user>'); remote2 with the phone's nonce and signature, the other device's nonce and signature, the 4-digit
// code of the exchange, which the person types on the other device; then remote3 waits until a person accepts there – the accepted
// answer carries the grant (a long one in pieces) sealed under the session key (Membership: certificate, row, company, its PCs). With
// nine digits alone or a link another app opened (`digitsAlone`) this phone shows four more digits of its own, which only the person carries over: the other device
// returns a MAC over them (`typed`) before this phone says anything about itself, shows a sentence of that device or takes a grant. Were
// they wrong, this phone says so (`again`) and they are typed once more, three wrong ones at most by its own count. A wait that gets
// no answer is asked again until the other device's request is over; one that ends here is taken back there. identity-sync P8: no token – the link names the phone. Ported from relay/RemotePair.java.
// Never: trusts a device whose certificate does not prove the code, an acceptance without the session key's MAC, or a grant that does
// not open with that key, is not for this phone or is from another company than the certificate that answered; logs a digit it shows.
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
    /// One piece is asked for this often at least, and for a minute: that long the other device holds it (request-limits.ts heldUntil).
    /// Pairing.discovery paces the single-use introductions separately, even on a new socket.
    private static let partTries = 4
    var partMs: Int64 = 60_000
    var partPause: TimeInterval = 2.5
    /// The rest before a wait that got no answer is asked again, from the second one in a row on.
    var lostPace = Again.link
    /// The other device holds a wait open: a `pending` sooner than this is followed by a pause (join.ts: 1 s, 3 s).
    static let earlyMs: Int64 = 1_000
    var earlyPause: TimeInterval = 3
    /// The other device holds a request for 5 minutes from remote2 on (requests.ts REQUEST_TTL_MS); a minute more for its last answer.
    static let requestMs: Int64 = 5 * 60_000 + lastAnswerMs
    static let lastAnswerMs: Int64 = 60_000
    private let limitMs: Int64
    /// Wrong last four digits one request takes (typed-code.ts CODE_TRIES).
    static let codeTries = 3
    /// After wrong digits it holds the request a minute more at least (request-limits.ts heldUntil), and here too a minute for its last answer.
    static let againMs: Int64 = 2 * 60_000
    static let tooLate = "Nobody accepted it in time."
    static let nobodyTyped = "Nobody typed the code in time."
    /// Away until the time was over, before anything could be accepted there; `lostText`: after that.
    static let noWay = "The other device is not reachable any more. Check the internet on both devices, then try again."
    static let lostText = "The connection to the other device was lost. If you accepted there, its Settings › Devices may list an unused iPhone: remove it, then ask again."
    /// The device answers and does not know the request, long before its time is over.
    static let forgotten = "The other device no longer has this request. It may have restarted. Ask again."
    static let notThese = "The other device did not have the right code. Nothing was added here. Look in Settings › Devices on your other device and remove one you do not know. Then ask again. If it happens twice, a different device is answering: use the QR code."
    static let fourOnly = "Type only the 4 digits this iPhone shows. Ask again."
    // what this phone says for the other device while its last four digits are not proven: picked by the status or the error's code alone
    static let notAccepted = "The other device did not accept. Look there for the reason, or ask again with the QR code."
    static let tooMany = "Too many requests. Try again in a few minutes, or use the QR code."
    static let notReachable = "The other device is not reachable."
    static let nameOrEarlier = "The name you join with may be taken there, or an earlier request of this device still waits. Try another name, wait a minute, or use the QR code."
    static let refused = "The other device refused the request. Try again, or use the QR code."
    /// It runs an Autark that takes no name (before 0.3.67) and would make a person called like this iPhone.
    static let takesNoName = "Update Autark on the other device, then try again."

    /// The other device did not take this phone's way back (its goodbye) and ended the request: it may be asked once more, as a new device.
    struct AskAgain: Error {}

    /// A Company ID and nobody named, or a name the company does not take (`note`: its reason): the person says who joins (Pairing.whoJoins).
    struct Nameless: Error { let company: String; let note: String? }

    /// What the phone shows while a person decides on a device of the company.
    public final class Asked {
        /// The four digits of the exchange, which the other device knows too.
        public let code: String
        /// The person types the code on the other device; false: an older one, which shows it and has an Accept.
        public let types: Bool
        /// This phone's own four digits, after nine typed ones: for the screen, never for a log. The other device learns them from the person.
        let last: String?
        /// What stands on the screen: four digits, or eight.
        public var shown: String { code + (last ?? "") }
        /// As that device calls itself, for the pairing to keep; the screen shows `shownName`.
        public let pcName: String
        var shownName: String { CodeWords.unproven(pcName) }
        public let pcDeviceId: String?
        /// 'company' (a Company ID) or 'personal' (a My ID: `user`'s); `company` and `person` as the other device named them ("" if none).
        public let kind: String
        public let user: Int
        public let company: String
        public let person: String
        /// The key of the company whose certificate answered: the grant has to be this company's.
        let companyKey: String
        let lookup: String
        /// When the other device's request is over, with the minute for its last answer (Clock.steadyMs).
        let ends: Int64
        let session: String
        let key: Bytes
        let transcript: Bytes
        /// The other device took the name of who joins with remote2; `fresh`: a new person's.
        var named = false
        var fresh = false

        init(code: String, types: Bool, last: String?, pc: JSONObject, kind: String, user: Int, company: String, person: String, companyKey: String, lookup: String, ends: Int64, session: String, key: Bytes, transcript: Bytes) {
            self.code = code; self.types = types; self.last = last
            let name = Membership.label(Json.str(pc, "name"))
            self.pcName = name.isEmpty ? "Device" : name
            self.pcDeviceId = Json.str(pc, "id")
            self.kind = kind; self.user = user; self.company = company; self.person = person
            self.companyKey = companyKey; self.lookup = lookup; self.ends = ends; self.session = session; self.key = key; self.transcript = transcript
        }

        /// "Joining Teydra Lab as Ana's device" (a My ID, or a Company ID with someone who is there), "… as Ana" (a new one) or "… as a new person" (nobody named).
        public var joining: String {
            let into = "Joining " + (company.isEmpty ? "the company" : CodeWords.unproven(company))
            if !person.isEmpty { return into + " as " + CodeWords.unproven(person) + (fresh ? "" : "'s device") }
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
    private let fresh: Bool
    let info: JSONObject
    /// Nine typed digits or an opened link name the company, no key this phone can rely on does.
    let digitsAlone: Bool
    /// The other device returned this phone's own four digits.
    private var proven = false
    /// remote2 went out: the other device has this request.
    private(set) var revealed = false
    /// The four digits this phone shows already for the way over the public relays (PairLanes); nil: this request makes its own.
    var four: String?
    /// The request over the public relays that goes beside this one, for the other device to show one row for both; nil: there is none.
    var ask2: String?
    /// Asked before the company is taken: false, when the other way was first.
    var claim: () -> Bool = { true }
    /// A person there, or the digits, decided against it.
    private(set) var settled = false
    private let lock = NSLock()
    /// What cancel() takes back: known from remote1's answer on, nil again once the other device was told.
    private var open: (session: String, key: Bytes)?

    /// `deviceId` "dev_…" and `name` (≤ 60 UTF-16 units) as the company will store them; `seed` the phone's Ed25519 key; `have`: the
    /// keys of the companies this phone holds already, `mark`: its device mark, `back`: its goodbye from before (AboutPhone);
    /// `person`: who joins with a Company ID (without it the device there cannot accept), `fresh`: a new person, never someone who is in that company already;
    /// `digitsAlone`: the person typed nine digits or another app opened the link, and no key vouches for the company.
    public convenience init(transport: @escaping Transport, seed: Bytes, deviceId: String, name: String?, digitsAlone: Bool, have: [String] = [], mark: String? = nil, back: JSONObject? = nil, person: String? = nil, fresh: Bool = false) {
        self.init(transport: transport, seed: seed, deviceId: deviceId, name: name, digitsAlone: digitsAlone, have: have, mark: mark, back: back, person: person, fresh: fresh, limitMs: RemotePair.requestMs)
    }

    init(transport: @escaping Transport, seed: Bytes, deviceId: String, name: String?, digitsAlone: Bool, have: [String] = [], mark: String? = nil, back: JSONObject? = nil, person: String? = nil, fresh: Bool = false, limitMs: Int64) {
        self.limitMs = limitMs
        self.digitsAlone = digitsAlone
        self.transport = transport
        self.seed = seed
        self.have = have
        self.mark = mark
        self.back = back
        self.person = Membership.label(person)
        self.fresh = fresh
        self.info = RemotePair.about(deviceId: deviceId, name: name, seed: seed)
    }

    /// What this phone says of itself when it asks to be let in.
    static func about(deviceId: String, name: String?, seed: Bytes) -> JSONObject {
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
        return ["id": deviceId, "name": label.isEmpty ? "iPhone" : label, "kind": "phone",
                     "pub": Crypto.b64url(Crypto.ed25519Public(seed: seed)), "addresses": [Any]()]
    }

    /// A new device id a device of the company accepts (dev_ + 20 base-36 characters).
    public static func newDeviceId() -> String {
        let digits = Array("0123456789abcdefghijklmnopqrstuvwxyz")
        var out = "dev_"
        for b in Crypto.random(20) { out.append(digits[Int(b) % 36]) }
        return out
    }

    /// remote1 and remote2: the code of the exchange. `found`: the device found under `code` (its key, its certificate's company key).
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
        let types = first["types"] as? Bool == true
        let last = digitsAlone && types ? (four ?? RemotePair.fourDigits()) : nil
        let nb = Crypto.random(16)
        var proof: JSONObject = ["kind": "remote2", "session": session, "nb": Crypto.b64url(nb), "sig": Crypto.b64url(Crypto.sign(seed: seed, message: RemotePair.signed("B", t)))]
        if last != nil { proof["digits"] = 8 } // whether this phone was there before follows once that device returned the digits
        else if back != nil { proof["back"] = true } // the device asks its person once it has read the goodbye (remote3's about)
        if let ask2 = ask2 { proof["ask2"] = ask2 }
        let names = kind == "company" && !person.isEmpty
        if names {
            proof["name"] = person
            proof["new"] = fresh
            proof["mac"] = RemotePair.mac(key: key, label: "remote-name", parts: [session, person, fresh])
        }
        revealed = true
        let from = Clock.steadyMs() // the request lives there from remote2 on
        let answer = try transport(proof, RemotePair.stepMs)
        let second: JSONObject
        do { second = try checked(answer) } catch let error as AutarkError {
            // to remote2 a `conflict` is about the name alone (requests.ts onReveal)
            if names, (answer["error"] as? JSONObject).flatMap({ Json.str($0, "code") }) == "conflict" { throw Nameless(company: cert.company, note: error.message) }
            throw error
        }
        guard let na = RemotePair.bytes(Json.str(second, "na"), 16), let sig = Json.str(second, "sig"),
              RemotePair.commitment(ephA: ephA, ephB: eph.pub, na: na) == commit,
              Crypto.verify(publicKey: pcPub, message: RemotePair.signed("A", t), signature: Crypto.fromB64url(sig)) else {
            throw AutarkError("The other device could not prove its identity – or one of the two runs an older Autark: update both.")
        }
        let asked = Asked(code: RemotePair.code(t: t, na: na, nb: nb), types: types, last: last, pc: pc, kind: kind, user: user, company: Membership.label(Json.str(first, "company")),
                     person: kind == "personal" ? Membership.label(Json.str(first, "person")) : person, companyKey: cert.company, lookup: code, ends: from + limitMs,
                     session: session, key: key, transcript: t)
        asked.named = names && second["named"] as? Bool == true
        asked.fresh = names && fresh
        return asked
    }

    /// remote3 until a person decides on a device of the company (each wait ≤ 55 s there) or its request is over; accepted: the grant, opened
    /// and checked. With this phone's own digits the other device first returns them (`typed`); only then it hears `about` and `proved`.
    /// Wrong ones are typed again there. Each answer names its try, so one that comes twice or late costs none.
    /// A wait that gets no answer is asked again, with a growing rest, until the request's time is over: the other device keeps its answer that long.
    /// Whatever ends it here, the other device hears that.
    public func awaitAccept(_ asked: Asked, cancelled: () -> Bool) throws -> Accepted {
        do { return try accepted(asked, cancelled: cancelled) } catch {
            cancel()
            throw error
        }
    }

    private func accepted(_ asked: Asked, cancelled: () -> Bool) throws -> Accepted {
        func late() -> AutarkError { AutarkError(asked.types && !proven ? RemotePair.nobodyTyped : RemotePair.tooLate) }
        var wait: JSONObject = ["kind": "remote3", "session": asked.session, "parts": true, "mac": RemotePair.mac(key: asked.key, label: "remote-wait", parts: [asked.session])]
        var proved = asked.last == nil
        func tell() {
            if let about = AboutPhone.seal(sessionKey: asked.key, transcript: asked.transcript, have: have, mark: mark, back: back) { wait["about"] = about }
        }
        if proved { tell() }
        var wrong = 0 // wrong last four digits, by this phone's own count
        var ends = asked.ends
        var lost = 0 // waits in a row without an answer
        while !cancelled() {
            let started = Clock.steadyMs()
            // iOS ends the socket of a locked phone: the first question after that goes out even past the end, so that the other device says how it ended
            if started >= ends, lost != 1 { throw lost == 0 ? late() : AutarkError(proved ? RemotePair.lostText : RemotePair.noWay) }
            let answer: JSONObject
            do { answer = try transport(wait, RemotePair.waitMs) } catch {
                if RelayLink.needsUpdate(error) { throw error }
                lost += 1
                if lost > 1 { rest(Again.againIn(lost - 1, lostPace), until: ends, cancelled: cancelled) }
                continue
            }
            let missed = lost > 0
            lost = 0
            let reply = try checked(answer)
            let status = Json.str(reply, "status")
            let old = !proved && status == "typed" && reply["try"] != nil && Proofs.n(reply["try"]) != wrong + 1 // about another try: no answer yet
            if old || status == "pending" {
                if Clock.steadyMs() - started < RemotePair.earlyMs { rest(Int64(earlyPause * 1000), until: ends, cancelled: cancelled) }
                continue
            }
            if status == "declined" || status == "expired" { over() }
            if status == "expired", Clock.steadyMs() < asked.ends - RemotePair.lastAnswerMs { throw AutarkError(RemotePair.forgotten) }
            if status == "expired", missed, proved { throw AutarkError(RemotePair.lostText) } // what was decided there meanwhile, this phone cannot know
            if status == "declined" {
                if proved, back != nil, reply["again"] as? Bool == true { throw AskAgain() }
                settled = true
                if digitsAlone, !proven { throw AutarkError(RemotePair.notAccepted) }
                let reason = RemotePair.said(Json.str(reply, "reason"))
                throw AutarkError(reason.isEmpty ? "The other device declined." : reason)
            }
            if let last = asked.last, !proved || status == "typed" {
                if !proved, status != "typed", status != "accepted" { throw late() }
                if proved || status != "typed" { settled = true; throw AutarkError(RemotePair.notThese) }
                let own = RemotePair.typedMac(key: asked.key, session: asked.session, last: last, n: wrong + 1)
                guard let typed = Json.str(reply, "typed"), Crypto.constantEquals(Crypto.utf8(own), Crypto.utf8(typed)) else {
                    wrong += 1
                    if reply["try"] == nil || wrong >= RemotePair.codeTries { settled = true; throw AutarkError(RemotePair.notThese) }
                    wait["again"] = RemotePair.mac(key: asked.key, label: "remote-again", parts: [asked.session, wrong])
                    ends = max(ends, Clock.steadyMs() + RemotePair.againMs)
                    continue
                }
                proved = true
                proven = true
                wait["again"] = nil
                wait["proved"] = true
                tell()
                continue
            }
            if status == "typed", asked.types { settled = true; throw AutarkError(RemotePair.fourOnly) }
            if status != "accepted" { throw late() }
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
            guard company.companyPub == asked.companyKey, asked.kind != "company" || company.companyId == asked.lookup else {
                throw AutarkError("The answer is from another company than the one you asked for. Nothing was added.")
            }
            guard let deviceId = (grant["phone"] as? JSONObject).flatMap({ Json.str($0, "deviceId") }) else { throw AutarkError("Update Autark on the other device.") }
            if !claim() { throw AutarkError("Cancelled.") }
            return Accepted(deviceId: deviceId, company: company, pcs: Membership.pcs(grant))
        }
        throw AutarkError("Cancelled.")
    }

    /// The other device's proof that it was given the last four digits, for try `n`: from the second on the number is in it.
    static func typedMac(key: Bytes, session: String, last: String, n: Int) -> String {
        mac(key: key, label: "remote-typed", parts: n > 1 ? [session, last, n] : [session, last])
    }

    /// The rest before the next question, so that none ever spins; a cancel ends it.
    private func rest(_ ms: Int64, until ends: Int64 = .max, cancelled: () -> Bool) {
        let end = min(ends, Clock.steadyMs() + ms)
        while !cancelled(), Clock.steadyMs() < end { Thread.sleep(forTimeInterval: 0.05) }
    }

    /// The sealed grant from its pieces (remote3 with `part`, MAC'd); only the whole opens. A piece that fails is asked for again.
    private func collect(_ asked: Asked, parts: Int, cancelled: () -> Bool) throws -> String {
        guard parts >= 1, parts <= RemotePair.partsMax else { throw AutarkError("The other device's answer is too long for this app – update Autark on both devices.") }
        let incomplete = AutarkError("The other device accepted, but its answer did not arrive completely. Try again.")
        var sealed = ""
        var part = 0
        var tries = 0
        var since = Clock.steadyMs()
        while part < parts {
            if cancelled() { throw AutarkError("Cancelled.") }
            let body: JSONObject = ["kind": "remote3", "session": asked.session, "part": part, "mac": RemotePair.mac(key: asked.key, label: "remote-part", parts: [asked.session, part])]
            let reply: JSONObject?
            do { reply = try step(body, RemotePair.stepMs) } catch {
                if RelayLink.needsUpdate(error) { throw error }
                reply = nil
            }
            if let reply {
                // anything else, another piece than the asked one too: the request ended there
                guard Json.str(reply, "status") == "part", Json.num(reply, "part", -1) == part, let piece = Json.str(reply, "grant"), !piece.isEmpty else { throw incomplete }
                sealed += piece
                part += 1
                tries = 0
                since = Clock.steadyMs()
                continue
            }
            tries += 1
            if tries >= RemotePair.partTries, Clock.steadyMs() - since >= partMs { throw incomplete }
            rest(Int64(partPause * 1000), cancelled: cancelled)
        }
        return sealed
    }

    /// A request the other device still holds open: cancel() has not reached it.
    var untold: Bool { lock.lock(); defer { lock.unlock() }; return open != nil }

    /// The other device ended this request itself: there is nothing to take back.
    private func over() { lock.lock(); open = nil; lock.unlock() }

    /// Tells the other device this request ends, once (≤ 3 s); one that did not arrive can be sent again. Whoever comes second waits until that is done.
    public func cancel() {
        lock.lock(); defer { lock.unlock() }
        guard let asked = open else { return } // nothing a person there could accept
        let told = try? transport(["kind": "remoteCancel", "session": asked.session, "mac": RemotePair.mac(key: asked.key, label: "remote-cancel", parts: [asked.session])] as JSONObject, 3_000)
        if told != nil { open = nil }
    }

    private func step(_ body: JSONObject, _ timeoutMs: Int) throws -> JSONObject { try checked(try transport(body, timeoutMs)) }

    /// An answer of the other device; a refusal is thrown, in its own words once it is proven.
    private func checked(_ reply: JSONObject) throws -> JSONObject {
        if reply["ok"] as? Bool == true { return reply }
        let error = reply["error"] as? JSONObject
        if digitsAlone, !proven {
            switch error.flatMap({ Json.str($0, "code") }) {
            case "rate_limited": throw AutarkError(RemotePair.tooMany)
            case "unavailable": throw AutarkError(RemotePair.notReachable)
            case "conflict": throw AutarkError(RemotePair.nameOrEarlier)
            default: throw AutarkError(RemotePair.refused)
            }
        }
        let message = RemotePair.said(error.flatMap { Json.str($0, "message") })
        throw AutarkError(message.isEmpty ? "The other device refused the request." : message)
    }

    /// A sentence of the other device as this phone shows it: one line, at most 200 characters, no digits that read as a code.
    static func said(_ text: String?) -> String {
        var line = ""
        for scalar in (text ?? "").unicodeScalars.prefix(2_000) {
            let control = scalar.value < 0x20 || (scalar.value >= 0x7f && scalar.value < 0xa0)
            line.unicodeScalars.append(control ? " " : scalar)
        }
        let words = line.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return String(CodeWords.unproven(words).prefix(200))
    }

    /// Four digits from the system's secure random source, each of the 10,000 equally likely.
    private static func fourDigits() -> String {
        var system = SystemRandomNumberGenerator()
        let digits = String(Int.random(in: 0..<10_000, using: &system))
        return String(repeating: "0", count: 4 - digits.count) + digits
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
