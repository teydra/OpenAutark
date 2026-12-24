// Owns: the proof by which a person's new device joins the others ("My ID", 23.12.2026), byte for byte as the desktop's
// apps/desktop/src/shared/link/digit-proof.ts, where the why of every rule stands (vectors: Tests/CoreTests/ProofVectors.swift):
//   new -> old  ask    { key, request, y, mark? }   old -> new  answer { y, proof }   new -> old  end { proof }
// The old device proves first. A wrong try is exactly one guess and tells nothing more, so everything is used once and a wrong proof
// closes the new device's request for every device it asked. It gives back no digits and no key before the proof.
// Never: sockets, screens, time, how many tries a person or a stranger has, or the list.
import Foundation

public enum DigitProof {
    /// Bytes of the value in a scanned code.
    public static let scanBytes = 16
    private static let requestBytes = 16

    /// Everything the other side can cause: wrong digits, a changed message, a bad point. It never says which.
    public struct NoMatch: Error, Equatable {}

    /// What a side has after the other one proved the digits: whom it talks to, a key per direction, and the value of this join.
    public struct Proven {
        public let peer: String
        public let send: Bytes
        public let receive: Bytes
        public let join: String
    }

    /// Where fresh scalars and values come from: always `real`, except in the vector test.
    struct Fresh {
        let scalar: () -> Bytes
        let bytes: (Int) -> Bytes
        static var real: Fresh { Fresh(scalar: { Crypto.x25519Pair().secret }, bytes: { Crypto.random($0) }) }
    }

    /// Two digits for a new device to show, every pair equally likely (200 of a byte's 256 values are taken).
    public static func newDigits() -> String { newDigits(.real) }

    static func newDigits(_ fresh: Fresh) -> String {
        while true {
            let value = fresh.bytes(1)[0]
            if value < 200 { return "\(value % 100 / 10)\(value % 10)" }
        }
    }

    // MARK: the new device

    /// The new device's side: one request with one pair of digits, asked of every device that answers for the number. The first wrong
    /// proof from any of them closes it for all, so however many devices a cheat plays he has one guess. Two right proofs are both
    /// given back: whoever calls this takes none of them then.
    public final class Request {
        private let digits: String
        private let root: String
        private let key: String
        private let scanned: Bytes?
        private let fresh: Fresh
        private let lock = NSLock()
        private var over = false

        /// `scanned` is the value in the code this device read, or nil when the number was typed.
        public convenience init(digits: String, root: String, key: String, scanned: Bytes?) throws {
            try self.init(digits: digits, root: root, key: key, scanned: scanned, fresh: .real)
        }

        init(digits: String, root: String, key: String, scanned: Bytes?, fresh: Fresh) throws {
            try needDigits(digits)
            try needKeys(root, key)
            try needScanned(scanned)
            self.digits = digits
            self.root = root
            self.key = key
            self.scanned = scanned
            self.fresh = fresh
        }

        public var closed: Bool { lock.lock(); defer { lock.unlock() }; return over }
        public func close() { lock.lock(); over = true; lock.unlock() }

        /// A session of its own with the device that has the person key `peer`.
        public func to(_ peer: String) throws -> Asked {
            lock.lock()
            defer { lock.unlock() }
            try needKeys(peer)
            if over { throw AutarkError("this request is over") }
            let pair = Pair(root: root, newKey: key, oldKey: peer)
            let request = fresh.bytes(requestBytes), scalar = fresh.scalar()
            let y = try start(digits: digits, scanned: scanned, pair: pair, request: request, scalar: scalar)
            var ask: JSONObject = ["key": key, "request": Crypto.b64url(request), "y": Crypto.b64url(y)]
            if let scanned = scanned { ask["mark"] = Crypto.b64url(mark(scanned, pair, request, y)) }
            return Asked(of: self, peer: peer, ask: ask, request: request, y: y, scalar: scalar)
        }

        /// One after another (the lock): of two answers that come together, the second is looked at only when the first was right.
        fileprivate func check(_ asked: Asked, _ answer: JSONObject) throws -> Checked {
            lock.lock()
            defer { lock.unlock() }
            let own = asked.scalar
            asked.scalar = nil
            guard let scalar = own, !over else { throw AutarkError("this request is over") }
            do {
                let yOld = try field(answer, "y", 32), proof = try field(answer, "proof", 32)
                let done = try conclude(scalar: scalar, other: yOld, request: asked.request, yNew: asked.y, yOld: yOld)
                guard Crypto.constantEquals(done.oldProof, proof) else { throw NoMatch() }
                return Checked(end: ["proof": Crypto.b64url(done.newProof)], proven: Proven(peer: asked.peer, send: done.toOld, receive: done.toNew, join: done.join))
            } catch {
                over = true
                throw NoMatch()
            }
        }
    }

    /// One device the new device asks.
    public final class Asked {
        /// The message to it.
        public let ask: JSONObject
        private let of: Request
        fileprivate let peer: String
        fileprivate let request: Bytes
        fileprivate let y: Bytes
        fileprivate var scalar: Bytes?

        fileprivate init(of: Request, peer: String, ask: JSONObject, request: Bytes, y: Bytes, scalar: Bytes) {
            self.of = of
            self.peer = peer
            self.ask = ask
            self.request = request
            self.y = y
            self.scalar = scalar
        }

        /// Checks the old device's proof, once.
        public func check(_ answer: JSONObject) throws -> Checked { try of.check(self, answer) }
    }

    /// The old device's proof was right: `end` goes to it at once.
    public struct Checked {
        public let end: JSONObject
        public let proven: Proven
    }

    // MARK: the old device

    /// The old device's side. Nil when the message is no request, or says it was scanned and does not prove `scanned`, the value in this
    /// device's code (nil when it shows none): that one is dropped without a word.
    public static func hear(_ ask: JSONObject, root: String, key: String, scanned: Bytes?) throws -> Heard? {
        try hear(ask, root: root, key: key, scanned: scanned, fresh: .real)
    }

    static func hear(_ ask: JSONObject, root: String, key: String, scanned: Bytes?, fresh: Fresh) throws -> Heard? {
        try needKeys(root, key)
        try needScanned(scanned)
        guard let peer = ask["key"] as? String, read(peer, 32) != nil,
              let request = read(ask["request"], requestBytes), let y = read(ask["y"], 32) else { return nil }
        let pair = Pair(root: root, newKey: peer, oldKey: key)
        guard let said = ask["mark"] else { return Heard(pair: pair, request: request, yNew: y, value: nil, fresh: fresh) }
        guard let value = scanned, let proof = read(said, 32), Crypto.constantEquals(mark(value, pair, request, y), proof) else { return nil }
        return Heard(pair: pair, request: request, yNew: y, value: value, fresh: fresh)
    }

    /// A request an old device has heard. It takes digits once; after a wrong pair the new device has to ask again.
    public final class Heard {
        /// The key the new device says it has. It is proven only when `finish` gives it back as `peer`.
        public var key: String { pair.newKey }
        /// It read the code on this device's screen.
        public var scanned: Bool { value != nil }
        private let pair: Pair
        private let request: Bytes
        private let yNew: Bytes
        private let value: Bytes?
        private let fresh: Fresh
        private let lock = NSLock()
        private var typed = false
        private var closed = false
        private var done: Done?

        fileprivate init(pair: Pair, request: Bytes, yNew: Bytes, value: Bytes?, fresh: Fresh) {
            self.pair = pair
            self.request = request
            self.yNew = yNew
            self.value = value
            self.fresh = fresh
        }

        /// The person typed these digits: the message to the new device.
        public func answer(_ digits: String) throws -> JSONObject {
            lock.lock()
            defer { lock.unlock() }
            try needDigits(digits)
            if typed || closed { throw AutarkError("this request is over") }
            typed = true
            let scalar = fresh.scalar()
            let yOld = try start(digits: digits, scanned: value, pair: pair, request: request, scalar: scalar)
            guard let own = try? conclude(scalar: scalar, other: yNew, request: request, yNew: yNew, yOld: yOld) else { throw NoMatch() }
            done = own
            return ["y": Crypto.b64url(yOld), "proof": Crypto.b64url(own.oldProof)]
        }

        /// Checks the new device's proof, once.
        public func finish(_ end: JSONObject) throws -> Proven {
            lock.lock()
            defer { lock.unlock() }
            let last = done
            done = nil
            guard let own = last, !closed else { throw AutarkError("this request is over") }
            guard try Crypto.constantEquals(own.newProof, field(end, "proof", 32)) else { throw NoMatch() }
            return Proven(peer: pair.newKey, send: own.toNew, receive: own.toOld, join: own.join)
        }

        /// Ends it, also between `answer` and `finish`.
        public func close() { lock.lock(); closed = true; lock.unlock() }
    }

    // MARK: what both sides calculate

    /// Who takes part: R and the person device key of each side (base64url of 32 bytes, as they stand in the signed texts).
    fileprivate struct Pair {
        let newKey: String
        let names: Bytes
        init(root: String, newKey: String, oldKey: String) {
            self.newKey = newKey
            names = Cpace.lvCat(Crypto.utf8("wf-person-proof-v1"), Crypto.utf8(root), Crypto.utf8(newKey), Crypto.utf8(oldKey))
        }
    }

    private static func start(digits: String, scanned: Bytes?, pair: Pair, request: Bytes, scalar: Bytes) throws -> Bytes {
        let generator = try Cpace.generator(prs: Cpace.lvCat(Crypto.utf8(digits), scanned ?? []), ci: pair.names, sid: request)
        return try Crypto.x25519(secret: scalar, peerPublic: generator)
    }

    private static func mark(_ scanned: Bytes, _ pair: Pair, _ request: Bytes, _ y: Bytes) -> Bytes {
        Crypto.hmacSHA256(key: scanned, data: Cpace.lvCat(Crypto.utf8("wf-person-scan-v1"), pair.names, request, y))
    }

    /// Both proofs and what follows from the session key. Only `check` and `finish` hand on the keys.
    fileprivate struct Done {
        let newProof: Bytes
        let oldProof: Bytes
        let toOld: Bytes
        let toNew: Bytes
        let join: String
    }

    private static func conclude(scalar: Bytes, other: Bytes, request: Bytes, yNew: Bytes, yOld: Bytes) throws -> Done {
        let first = Cpace.Said(y: yNew, ad: Crypto.utf8("new")), second = Cpace.Said(y: yOld, ad: Crypto.utf8("old"))
        let isk = try Cpace.sessionKey(scalar: scalar, other: other, sid: request, first: first, second: second)
        let keys = Crypto.hkdf(ikm: isk, salt: [], info: "wf-person-proof-v1 keys", length: 80)
        return Done(newProof: Cpace.confirmation(isk: isk, sid: request, said: first), oldProof: Cpace.confirmation(isk: isk, sid: request, said: second),
                    toOld: Bytes(keys[0..<32]), toNew: Bytes(keys[32..<64]), join: Crypto.b64url(Bytes(keys[64..<80])))
    }

    /// The bytes of a base64url text of exactly `length` bytes in its one right spelling, else nil.
    private static func read(_ value: Any?, _ length: Int) -> Bytes? {
        guard let text = value as? String, text.utf8.count == (length * 4 + 2) / 3, let out = Crypto.fromB64url(text),
              Crypto.utf8(Crypto.b64url(out)) == Crypto.utf8(text) else { return nil }
        return out
    }

    /// A field of a message from outside, or no match.
    private static func field(_ message: JSONObject, _ name: String, _ length: Int) throws -> Bytes {
        guard let out = read(message[name], length) else { throw NoMatch() }
        return out
    }

    private static func needKeys(_ keys: String...) throws { for key in keys where read(key, 32) == nil { throw AutarkError("bad key") } }
    private static func needScanned(_ value: Bytes?) throws { if let value = value, value.count != scanBytes { throw AutarkError("bad scanned value") } }
    private static func needDigits(_ digits: String) throws {
        // Bytes, not characters: to Swift the digits of every script are numbers.
        guard digits.utf8.count == 2, digits.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { throw AutarkError("two digits are needed") }
    }
}
