// Owns: where two devices meet on public relays (29.12.2026), byte for byte as the PC's shared/link/find/roots.ts, ported from
// apps/android/.../relay/find/Roots.java: the root of two paired devices and of a device's door, and from a root the topic of the hour,
// the key that seals and the order of the relays. A relay sees random text on a random topic.
//   place   the bytes the relay order is worked out from: for a pair and a door the listener's fingerprint, one inbox for all of them;
//           where a pairing begins (a number, a QR code, a join code) the root itself, and its talk stays with the one it began on
// The find key is the X25519 form of the Ed25519 device key that every signed list already holds.
// A sealed message: base64 of iv (12) | AES-256-GCM of (length, 4 bytes big-endian | JSON | zeros up to one of sizes) and its tag.
// Vectors: apps/desktop/test/link-vectors/find-v1.json.
// Never: what a message says (Messages), relays, sockets or time.
import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

extension Find {
    enum Roots {
        static let hourSeconds = 3600, ivBytes = 12, tagBytes = 16, head = 4
        /// The plain sizes a message is filled up to, and the characters each of them gives.
        static let sizes = [512, 1024, 2048, 4096, 6116], chars = [720, 1404, 2768, 5500, 8192]
        /// The longest JSON a message can hold, in bytes.
        static let maxJson = 6116 - head

        // MARK: the roots

        /// The X25519 public key of an Ed25519 one: u = (1 + y) / (1 - y), y without the sign bit.
        static func findPublic(_ devicePublic: Bytes) throws -> Bytes {
            try need(devicePublic, 32)
            var turned = Bytes(devicePublic.reversed())
            turned[0] &= 0x7f
            let p = Mod.curve25519, y = p.reduce(Mod.limbs(turned))
            return Mod.bytes(p.multiply(p.add(y, Mod.one), p.inverse(p.subtract(Mod.one, y)))).reversed()
        }

        /// The root of two devices, for the keeper of `seed`, its Ed25519 seed. Throws for a key that gives nothing secret.
        static func pair(_ seed: Bytes, _ theirDevicePublic: Bytes) throws -> Bytes {
            try need(seed, 32)
            let shared = try Crypto.x25519(secret: Bytes(Crypto.sha512(seed).prefix(32)), peerPublic: findPublic(theirDevicePublic))
            let mine = place(Crypto.ed25519Public(seed: seed)), theirs = place(theirDevicePublic)
            return Crypto.hkdf(ikm: shared, salt: mine.lexicographicallyPrecedes(theirs) ? mine + theirs : theirs + mine, info: "wf-root-pair-v1", length: 32)
        }

        /// Where the listener with this device key stands with its pairs and its door.
        static func place(_ listenerPublic: Bytes) -> Bytes { Crypto.sha256(listenerPublic) }

        /// The door of a device, for one it does not know yet.
        static func door(_ listenerPublic: Bytes) -> Bytes { Crypto.sha256(Crypto.utf8("wf-root-door-v1|" + Crypto.hex(place(listenerPublic)))) }

        /// Where a pairing goes on: the root, and the bytes its relays are ordered by.
        struct Meeting: Equatable {
            let root: Bytes
            let place: Bytes
            init(_ root: Bytes, _ place: Bytes) { self.root = root; self.place = place }
            init(_ root: Bytes) { self.init(root, root) }
        }

        /// Where whoever has these nine digits asks a person's devices, or a company's main PC.
        static func number(_ number: String, company: Bool) throws -> Meeting {
            guard number.utf8.count == 9, number.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { throw AutarkError("a number has nine digits") }
            return Meeting(Crypto.sha256(Crypto.utf8("wf-root-" + (company ? "company" : "person") + "-v1|" + number)))
        }

        /// From the 16 random bytes in a QR code.
        static func qr(_ value: Bytes) throws -> Meeting {
            try need(value, 16)
            return Meeting(Crypto.sha256(Crypto.utf8("wf-root-qr-v1|") + value))
        }

        /// From the last 43 characters of a join code.
        static func code(_ last43: String) throws -> Meeting {
            guard last43.utf8.count == 43, Strict.isLetters(last43) else { throw AutarkError("43 characters are needed") }
            return Meeting(Crypto.sha256(Crypto.utf8("wf-root-code-v1|" + last43)))
        }

        /// What an `ask` and its `take` share from here on. Throws for a key that gives nothing secret.
        static func talk(_ mine: Bytes, _ theirs: Bytes, _ q: Bytes, _ began: Meeting) throws -> Meeting {
            try need(q, 16)
            return Meeting(Crypto.hkdf(ikm: try Crypto.x25519(secret: mine, peerPublic: theirs), salt: q, info: "wf-root-talk-v1", length: 32), began.place)
        }

        // MARK: topic, order, keys

        static func derive(_ root: Bytes, _ label: String) -> Bytes { Crypto.hkdf(ikm: root, salt: [], info: "no-server/find/1/" + label, length: 32) }

        static func hour(_ seconds: Int) -> Int { seconds / hourSeconds }

        /// The topic of an hour: 64 hex characters, the event's `p` tag. `topicKey`: derive(root, "topic").
        static func topic(_ topicKey: Bytes, _ hour: Int) -> String { Crypto.hex(Crypto.hmacSHA256(key: topicKey, data: Crypto.utf8("t\(hour)"))) }

        /// All relays of the list in the order both sides walk them: the smallest value first.
        static func order(_ place: Bytes, _ relays: [String]) -> [String] {
            let rank = derive(place, "rank")
            return relays.map { ($0, Crypto.hmacSHA256(key: rank, data: Crypto.utf8($0))) }
                .sorted { $0.1.lexicographicallyPrecedes($1.1) }.map { $0.0 }
        }

        // MARK: the seal

        /// The content of an event. `iv`: 12 fresh random bytes, never used twice.
        static func seal(_ sealKey: Bytes, _ json: Bytes, _ iv: Bytes) throws -> String {
            try need(iv, ivBytes)
            guard let size = sizes.first(where: { head + json.count <= $0 }) else { throw AutarkError("a message holds at most \(maxJson) bytes") }
            let length = UInt32(json.count)
            let plain = [UInt8(length >> 24), UInt8(length >> 16 & 255), UInt8(length >> 8 & 255), UInt8(length & 255)] + json + Bytes(repeating: 0, count: size - head - json.count)
            let box = try AES.GCM.seal(plain, using: SymmetricKey(data: sealKey), nonce: AES.GCM.Nonce(data: iv))
            return Crypto.b64Std(iv + Bytes(box.ciphertext) + Bytes(box.tag))
        }

        /// The JSON bytes in an event's content; nil: another length or spelling, another key, or changed. What the filling holds is not looked at.
        static func open(_ sealKey: Bytes, _ content: String) -> Bytes? {
            guard let size = chars.firstIndex(of: content.utf8.count).map({ sizes[$0] }),
                  let all = Strict.b64(content), all.count == ivBytes + size + tagBytes,
                  let box = try? AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: Bytes(all[..<ivBytes])), ciphertext: Bytes(all[ivBytes..<(ivBytes + size)]), tag: Bytes(all[(ivBytes + size)...])),
                  let opened = try? AES.GCM.open(box, using: SymmetricKey(data: sealKey)) else { return nil }
            let plain = Bytes(opened)
            let length = plain[..<head].reduce(0) { $0 << 8 | Int($1) }
            return length <= size - head ? Bytes(plain[head..<(head + length)]) : nil
        }

        private static func need(_ bytes: Bytes, _ length: Int) throws { if bytes.count != length { throw AutarkError("\(length) bytes are needed") } }
    }
}
