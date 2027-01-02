// Owns: the envelope the public relays carry (29.12.2026), ported from apps/android/.../relay/find/Event.java: a Nostr event (NIP-01)
// of kind 21059, which they pass on and do not keep, with one `p` tag for the topic, signed (BIP-340) by a key made for this one
// event, so no two of them show the same sender.
// Never: what stands sealed in the content (Roots, Messages), or sending it (Line).

extension Find {
    struct Event {
        static let kind = 21059

        /// What its OK names.
        let id: String
        /// The whole line for a relay.
        let text: String

        init(topic: String, content: String, at: Int) { self.init(topic: topic, content: content, at: at, secret: Event.secret(), aux: Crypto.random(32)) }

        init(topic: String, content: String, at: Int, secret: Bytes, aux: Bytes) {
            let key = Mod.limbs(secret), point = Curve.times(key), pub = Crypto.hex(Mod.bytes(point.x)), tags = "[[\"p\",\"\(topic)\"]]"
            let hash = Crypto.sha256(Crypto.utf8("[0,\"\(pub)\",\(at),\(Event.kind),\(tags),\"\(content)\"]")) // all ASCII, nothing to escape
            id = Crypto.hex(hash)
            text = "[\"EVENT\",{\"id\":\"\(id)\",\"pubkey\":\"\(pub)\",\"created_at\":\(at),\"kind\":\(Event.kind),\"tags\":\(tags)"
                + ",\"content\":\"\(content)\",\"sig\":\"\(Crypto.hex(Event.sign(hash, key, point, aux)))\"}]"
        }

        private static func secret() -> Bytes {
            while true {
                let secret = Crypto.random(32), value = Mod.limbs(secret)
                if value != .zero, Mod.less(value, Mod.order.m) { return secret }
            }
        }

        static func publicKey(_ secret: Bytes) -> Bytes { Mod.bytes(Curve.times(Mod.limbs(secret)).x) }

        /// BIP-340. `secret` is at least 1 and below the order.
        static func sign(_ message: Bytes, _ secret: Bytes, _ aux: Bytes) -> Bytes {
            let key = Mod.limbs(secret)
            return sign(message, key, Curve.times(key), aux)
        }

        /// `point`: G times `secret`, half the work of a signature, which its event has already.
        private static func sign(_ message: Bytes, _ secret: Limbs, _ point: Curve.Point, _ aux: Bytes) -> Bytes {
            let n = Mod.order, d = Mod.bit(point.y, 0) ? n.subtract(.zero, secret) : secret
            let key = Mod.bytes(point.x), mask = tagged("BIP0340/aux", aux)
            let hidden = zip(Mod.bytes(d), mask).map { $0 ^ $1 }
            var k = n.reduce(Mod.limbs(tagged("BIP0340/nonce", hidden, key, message)))
            let nonce = Curve.times(k)
            if Mod.bit(nonce.y, 0) { k = n.subtract(.zero, k) }
            let r = Mod.bytes(nonce.x)
            let e = n.reduce(Mod.limbs(tagged("BIP0340/challenge", r, key, message)))
            return r + Mod.bytes(n.add(k, n.multiply(e, d)))
        }

        private static func tagged(_ tag: String, _ parts: Bytes...) -> Bytes {
            let name = Crypto.sha256(Crypto.utf8(tag))
            return Crypto.sha256(name + name + parts.flatMap { $0 })
        }
    }
}
