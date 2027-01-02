// Owns: the arithmetic of a pairing without a server, one for "my new device", "a friend", "join a company", the QR and the join code,
// byte for byte as apps/desktop/src/shared/link/typed/proof.ts, where the why of every rule stands, and as Android's relay/ProofV2.java:
//   asker -> taker  ask   { q, rk, kind, want }       taker -> asker  take { q, ak }
//   asker -> taker  point { y }                       taker -> asker  who  { y, proof, id, key, sig, chain }
//   asker -> taker  mine  { proof, key, sig, … }      taker -> asker  done { … }
// The secret (four digits, the QR's value or the code's last 16 bytes) goes into CPace (Cpace), so a wrong one is one guess and tells
// nothing more. Each check answers with the first thing that is wrong; nil: it holds. The words come in as Find.Messages reads them.
// Vectors: apps/desktop/test/link-vectors/proof-v2.json (Tests/CoreTests/ProofV2Tests).
// Never: messages, time, how many tries there are, which key was removed (the caller asks between `who` and the proof), or storage.
import Foundation

enum ProofV2 {
    /// What is wanted: `want` of the `ask`.
    static let device = "device", person = "person", company = "company"

    private static let places = Find.Pattern("[0-9]{9}|qr|code")

    /// What both sides know from `ask` and `take`. `place`: the nine digits, `qr` or `code`.
    struct Talk {
        let q: Bytes, rk: Bytes, ak: Bytes
        let kind: String, want: String, place: String

        init(q: Bytes, rk: Bytes, ak: Bytes, kind: String, want: String, place: String) throws {
            guard q.count == 16, rk.count == 32, ak.count == 32, places.fits(place) else { throw AutarkError("not a talk") }
            self.q = q
            self.rk = rk
            self.ak = ak
            self.kind = kind
            self.want = want
            self.place = place
        }
    }

    /// What a side has worked out: the 64 bytes `grant` is sealed under, both proofs, and the value of the `add` this pairing gives.
    struct Session {
        let session: Bytes, askerProof: Bytes, takerProof: Bytes
        let join: String
    }

    /// What the asker holds about the taker it looks for: the number it typed, the fingerprint in the QR, or the bind in the join code.
    enum Sought {
        case number(String), fingerprint(Bytes), bind(Bytes)
    }

    // MARK: the secret and the proofs

    static func isDigits(_ digits: String?) -> Bool {
        guard let digits = digits?.utf8 else { return false }
        return digits.count == 4 && digits.allSatisfy { (48...57).contains($0) }
    }

    /// The digits as they go into CPace; the other two secrets are bytes already.
    static func secret(_ digits: String) throws -> Bytes {
        guard isDigits(digits) else { throw AutarkError("not the digits of a request") }
        return Crypto.utf8(digits)
    }

    /// The last 43 characters of a join code: 16 bytes that name its maker (`bind`) and the 16 secret ones; nil: no code.
    static func codeParts(_ last43: String?) -> (bind: Bytes, secret: Bytes)? {
        guard let bytes = bytes32(last43) else { return nil }
        return (Bytes(bytes.prefix(16)), Bytes(bytes.suffix(16)))
    }

    /// CPace's channel identifier: what this pairing is about.
    static func channel(_ on: Talk) -> Bytes {
        Cpace.lvCat(Crypto.utf8("wf-proof-v2"), Crypto.utf8(on.want), Crypto.utf8(on.kind), Crypto.utf8(on.place), on.rk, on.ak)
    }

    /// A side's point `y`. `scalar`: new for each take, never used again.
    static func point(_ secret: Bytes, _ on: Talk, _ scalar: Bytes) throws -> Bytes {
        try Crypto.x25519(secret: scalar, peerPublic: Cpace.generator(prs: secret, ci: channel(on), sid: on.q))
    }

    /// What a side works out from its scalar and the other's point. A bad point throws, which counts like a wrong proof.
    static func conclude(_ on: Talk, scalar: Bytes, askerY: Bytes, takerY: Bytes, asker: Bool, takerId: String, takerKey: String) throws -> Session {
        guard let id = bytes32(takerId), let key = bytes32(takerKey) else { throw AutarkError("bad key") }
        let first = Cpace.Said(y: askerY, ad: []), second = Cpace.Said(y: takerY, ad: Cpace.lvCat(id, key))
        let session = try Cpace.sessionKey(scalar: scalar, other: asker ? takerY : askerY, sid: on.q, first: first, second: second)
        return Session(session: session, askerProof: Cpace.confirmation(isk: session, sid: on.q, said: first),
            takerProof: Cpace.confirmation(isk: session, sid: on.q, said: second),
            join: Crypto.b64url(Crypto.hkdf(ikm: session, salt: [], info: "wf-proof-v2 join", length: 16)))
    }

    /// Whether `proof` of a word is this one, in constant time.
    static func proofHolds(_ expected: Bytes, _ proof: Find.Value?) -> Bool {
        guard let given = bytes32(proof?.text) else { return false }
        return Crypto.constantEquals(expected, given)
    }

    /// 32 bytes in their one spelling (base64url without padding); nil: anything else.
    static func bytes32(_ text: String?) -> Bytes? { text.flatMap { PersonText.bytes($0, count: 32) } }

    // MARK: what is signed

    /// What `sig` in `who` and `mine` signs; each value as it stands in the messages, `y` the signer's own.
    static func signedText(_ word: String, q: String, rk: String, ak: String, y: String) -> String { "wf-\(word)-v2|\(q)|\(rk)|\(ak)|\(y)" }

    /// A note exactly for these two persons, signed by this device (Find.Rows.noteText).
    static func noteHolds(_ note: Find.Value?, me: String, them: String, by: String) -> Bool {
        guard let note = note?.object, PersonKey(them) != nil, Find.Value.text(me) != .text(them) else { return false }
        return note["me"] == .text(me) && note["them"] == .text(them) && note["by"] == .text(by)
            && Find.Rows.signed(.text(by), Find.Rows.noteText(me, them, by), note["signed"])
    }

    /// Whether `chain` leads from the person's root key `id` to the device key `key`: `open`, then each `add` signed by the device
    /// before it. That a device on the way was removed later does not show here: only a list says that.
    static func personChainHolds(_ chain: Find.Value?, _ id: String, _ key: String) -> Bool {
        guard let chain = chain?.list, let id = PersonKey(id) else { return false }
        return Find.Rows.leads(chain[...], id, key)
    }

    /// For a company the one certificate of `key`, signed by the company key `id`.
    static func companyChainHolds(_ chain: Find.Value?, _ id: String, _ key: String) -> Bool {
        guard let chain = chain?.list, chain.count == 1, let cert = Proofs.cert(chain[0].any, key: key) else { return false }
        return Find.Value.text(cert.company) == .text(id)
    }

    /// The 16 bytes a join code carries: the company key and the key of the device that made it.
    static func bind(_ company: Bytes, _ device: Bytes) -> Bytes {
        Bytes(Crypto.sha256(Crypto.concat(Crypto.utf8("wf-invite-v1|bind|"), company, Crypto.utf8("|"), device)).prefix(16))
    }

    // MARK: the checks, in their order

    private static func isSought(_ sought: Sought, _ id: String, _ key: String, _ want: String) -> Bool {
        guard let idBytes = bytes32(id), let keyBytes = bytes32(key) else { return false }
        switch sought {
        case .fingerprint(let print): return Crypto.sha256(keyBytes) == print
        case .bind(let given): return bind(idBytes, keyBytes) == given
        case .number(let number):
            if want == company { return Crypto.matchesCompany(id, code: number) }
            guard let root = PersonKey(id) else { return false }
            return PersonNumber.digits(PersonNumber.long(root)) == number
        }
    }

    /// The asker, before it looks at the proof: chain, signature, whether it is the one sought. `q`, `rk`, `ak`: as in the messages.
    static func checkWho(_ who: Find.Fields, q: String, rk: String, ak: String, want: String, sought: Sought) -> String? {
        guard let id = who["id"]?.text, let key = who["key"]?.text, bytes32(id) != nil, bytes32(key) != nil else { return "chain" }
        guard want == company ? companyChainHolds(who["chain"], id, key) : personChainHolds(who["chain"], id, key) else { return "chain" }
        guard let y = who["y"]?.text, Find.Rows.signed(.text(key), signedText("who", q: q, rk: rk, ak: ak, y: y), who["sig"]) else { return "sig" }
        return isSought(sought, id, key, want) ? nil : "id"
    }

    /// The taker: the proof first, then who it is that proved it. `y`: the asker's point, as in `point`.
    static func checkMine(_ mine: Find.Fields, q: String, rk: String, ak: String, want: String, y: String, takerId: String, takerKey: String, _ session: Session) -> String? {
        guard proofHolds(session.askerProof, mine["proof"]) else { return "proof" }
        guard let key = mine["key"]?.text, Find.Rows.signed(.text(key), signedText("mine", q: q, rk: rk, ak: ak, y: y), mine["sig"]) else { return "sig" }
        if want == person { return personChainHolds(mine["chain"], mine["id"]?.text ?? "", key) ? nil : "chain" }
        guard let dev = mine["dev"]?.object, want != company || dev["pub"] == .text(key) else { return "dev" }
        if want != device { return nil }
        guard let root = PersonKey(takerId), let by = PersonKey(takerKey), let new = PersonKey(key) else { return "joinSig" }
        return Find.Rows.signed(.text(key), PersonEntry.joinText(root, by: by, key: new, join: session.join), mine["joinSig"]) ? nil : "joinSig"
    }

    /// The entry that takes a new device in: `yes` is the taker's signature over PersonEntry.addText, `joinSig` the asker's.
    static func add(takerId: String, takerKey: String, key: String, join: String, yes: String, joinSig: String) -> Find.Fields {
        Find.Fields(("t", "add"), ("root", .text(takerId)), ("by", .text(takerKey)), ("key", .text(key)), ("join", .text(join)), ("yes", .text(yes)), ("sig", .text(joinSig)))
    }

    /// Whether `list` is the taker's My ID with the new device `me` in it, by exactly this pairing, and neither of the two is out.
    static func listHolds(_ list: Find.Value?, takerId: String, takerKey: String, me: String, join: String) -> Bool {
        guard let list = list?.list, PersonEntry.join(join) != nil, let root = PersonKey(takerId), let by = PersonKey(takerKey), let me = PersonKey(me) else { return false }
        var entries: [PersonEntry] = []
        for value in list {
            guard let entry = PersonEntry(value.any) else { return false }
            entries.append(entry)
        }
        guard case .open(let open)? = entries.first, open.root == root else { return false }
        let whole = PersonList(open).joined(Array(entries.dropFirst()))
        let own = whole.entries.contains { entry in
            guard case .add(let add) = entry else { return false }
            return add.by == by && add.key == me && add.join == join
        }
        let now = whole.standing
        return whole.entries.count == entries.count && own && now.finished == nil && now.now.contains(me) && now.now.contains(by)
    }

    /// The asker, before it stores anything. `me`: its device key; `myId`: its R when it wants a friend. A `grant` is only seen to be
    /// there: who opens it checks it.
    static func checkDone(_ done: Find.Fields, want: String, takerId: String, takerKey: String, me: String, myId: String?, join: String) -> String? {
        if want == person {
            guard let myId = myId else { return "note" }
            return noteHolds(done["note"], me: takerId, them: myId, by: takerKey) ? nil : "note"
        }
        guard done["dev"]?.object != nil else { return "dev" }
        if want == company { return done["grant"] == nil || done["grant"] == .null ? "grant" : nil }
        return listHolds(done["list"], takerId: takerId, takerKey: takerKey, me: me, join: join) ? nil : "list"
    }
}
