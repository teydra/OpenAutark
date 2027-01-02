// Owns: the functions of CPace (draft-irtf-cfrg-cpace-21, suite CPACE-X25519-SHA512, a first and a second side, key confirmation of its
// section 10.4), byte for byte as apps/desktop/src/shared/link/cpace.ts, where the why stands (vectors: Tests/CoreTests/ProofVectors.swift,
// the draft's own among them). The names are the draft's. Never: messages, order or randomness; nothing outside DigitProof and ProofV2 calls it.
import Foundation

enum Cpace {
    private static let dsi = Crypto.utf8("CPace255")
    private static let dsiIsk = Crypto.utf8("CPace255_ISK")
    /// SHA-512 reads blocks of 128 bytes: the secret fills the first one alone.
    private static let block = 128

    /// Length first (LEB128), then the bytes: two different lists never give the same text.
    static func lvCat(_ parts: Bytes...) -> Bytes {
        var out = Bytes()
        for part in parts {
            var rest = part.count
            repeat {
                out.append(UInt8(rest & 0x7f) | (rest > 0x7f ? 0x80 : 0))
                rest >>= 7
            } while rest > 0
            out += part
        }
        return out
    }

    /// generator_string of the draft: the secret `prs`, what both sides know (`ci`) and the session `sid`.
    static func generatorString(prs: Bytes, ci: Bytes, sid: Bytes) -> Bytes {
        let pad = max(0, block - 1 - lvCat(prs).count - lvCat(dsi).count)
        return lvCat(dsi, prs, Bytes(repeating: 0, count: pad), ci, sid)
    }

    /// The generator g of one session: only who has the same `prs`, `ci` and `sid` gets the same one.
    static func generator(prs: Bytes, ci: Bytes, sid: Bytes) throws -> Bytes {
        try Elligator.map(Bytes(Crypto.sha512(generatorString(prs: prs, ci: ci, sid: sid)).prefix(32)))
    }

    /// What a side said: its point Y and its associated data AD.
    struct Said {
        let y: Bytes
        let ad: Bytes
        var text: Bytes { lvCat(y, ad) }
    }

    /// The intermediate session key: from the own scalar, the other side's point and both messages, the first side's before the
    /// second's. Throws for a point that would give every scalar the same result (all zero, the draft's abort).
    static func sessionKey(scalar: Bytes, other: Bytes, sid: Bytes, first: Said, second: Said) throws -> Bytes {
        let k = try Crypto.x25519(secret: scalar, peerPublic: other)
        return Crypto.sha512(lvCat(dsiIsk, sid, k) + first.text + second.text)
    }

    /// A side's proof that it has the session key: a MAC over what this side said.
    static func confirmation(isk: Bytes, sid: Bytes, said: Said) -> Bytes {
        Crypto.hmacSHA256(key: Crypto.sha512(Crypto.utf8("CPaceMac") + sid + isk), data: said.text)
    }
}
