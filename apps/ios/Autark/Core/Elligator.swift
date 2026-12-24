// Owns: the map from 32 bytes to a point of Curve25519 (Elligator 2, RFC 9380 6.7.1, as draft-irtf-cfrg-cpace-21 A.4 uses it), byte
// for byte as apps/desktop/src/shared/link/elligator.ts (vectors: Tests/CoreTests/ProofVectors.swift). It turns the two digits of a
// joining device into the generator of Cpace. CryptoKit has no arithmetic of its own to offer for this, so the field stands here: 16
// limbs of 16 bits (the layout of TweetNaCl). The input is secret, so there is no branch and no index that depends on it.
// Never: hashing, keys or anything about a protocol.
import Foundation

enum Elligator {
    /// A number modulo p = 2^255 - 19: sum of limb[i] * 2^(16 i). Limbs may leave 0...65535 between two `carry`.
    private typealias Field = [Int64]

    /// The curve's constant A = 486662.
    private static let a: Field = [0x6d06, 0x7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    private static let p: Field = [0xffed, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff, 0x7fff]

    /// The point (its u coordinate) of 32 bytes; their highest bit does not count (RFC 7748, decodeUCoordinate).
    static func map(_ bytes: Bytes) throws -> Bytes {
        guard bytes.count == 32 else { throw AutarkError("bad input") }
        var r = Field(repeating: 0, count: 16)
        for i in 0..<16 { r[i] = Int64(bytes[2 * i]) | Int64(bytes[2 * i + 1]) << 8 }
        r[15] &= 0x7fff
        // v = -A / (1 + 2 r^2). The bottom is never 0, because -1/2 is no square.
        var bottom = mul(r, r)
        for i in 0..<16 { bottom[i] = 2 &* bottom[i] }
        bottom[0] = bottom[0] &+ 1
        var minusA = a
        for i in 0..<16 { minusA[i] = 0 &- a[i] }
        let v = mul(minusA, inverse(bottom))
        // v is on the curve when v^3 + A v^2 + v = v (v (v + A) + 1) is a square, else -v - A is.
        var vA = v
        for i in 0..<16 { vA[i] = v[i] &+ a[i] }
        var inner = mul(v, vA)
        inner[0] = inner[0] &+ 1
        let square = Int64(pack(squareness(mul(v, inner)))[0] & 1) // 1 is odd, p-1 is even
        var u = v
        for i in 0..<16 { u[i] = (2 &* square &- 1) &* v[i] &- (1 &- square) &* a[i] }
        return pack(u)
    }

    /// Brings the limbs back to 16 bits; what leaves the top comes in below, because 2^256 = 38 modulo p.
    private static func carry(_ f: inout Field) {
        for i in 0..<16 {
            let up = f[i] >> 16 // rounds down, also below zero
            f[i] = f[i] &- (up &* 65_536)
            if i < 15 { f[i + 1] = f[i + 1] &+ up } else { f[0] = f[0] &+ 38 &* up }
        }
    }

    private static func mul(_ x: Field, _ y: Field) -> Field {
        var wide = Field(repeating: 0, count: 32)
        for i in 0..<16 { for j in 0..<16 { wide[i + j] = wide[i + j] &+ x[i] &* y[j] } }
        var out = Field(repeating: 0, count: 16)
        for i in 0..<16 { out[i] = wide[i] &+ 38 &* wide[i + 16] }
        carry(&out)
        carry(&out)
        return out
    }

    /// x^(2^times) * y: x's exponent moved up by `times` bits, y's put below it.
    private static func join(_ x: Field, _ times: Int, _ y: Field) -> Field {
        var out = x
        for _ in 0..<times { out = mul(out, out) }
        return mul(out, y)
    }

    /// x^e for an exponent of 250 ones in binary, the start of both that are needed here.
    private static func ones250(_ x: Field) -> Field {
        let ones2 = join(x, 1, x)
        let ones5 = join(join(ones2, 2, ones2), 1, x)
        let ones10 = join(ones5, 5, ones5)
        let ones20 = join(ones10, 10, ones10)
        let ones50 = join(join(ones20, 20, ones20), 10, ones10)
        let ones100 = join(ones50, 50, ones50)
        return join(join(ones100, 100, ones100), 50, ones50)
    }

    /// 1/x = x^(p-2), p-2 = 2^255 - 21 = 250 ones, then 01011.
    private static func inverse(_ x: Field) -> Field { join(join(join(ones250(x), 2, x), 2, x), 1, x) }

    /// x^((p-1)/2), (p-1)/2 = 2^254 - 10 = 250 ones, then 0110: 1 for a square, p-1 for any other number but 0.
    private static func squareness(_ x: Field) -> Field {
        let out = join(join(ones250(x), 2, x), 1, x)
        return mul(out, out)
    }

    /// The 32 bytes (little endian) of the one value below p.
    private static func pack(_ f: Field) -> Bytes {
        var t = f
        carry(&t)
        carry(&t)
        carry(&t)
        for _ in 0..<2 {
            var less = Field(repeating: 0, count: 16)
            var borrow: Int64 = 0
            for i in 0..<16 {
                let d = t[i] &- p[i] &- borrow
                borrow = 0 &- (d >> 16)
                less[i] = d &+ borrow &* 65_536
            }
            for i in 0..<16 { t[i] = t[i] &+ (1 &- borrow) &* (less[i] &- t[i]) }
        }
        var out = Bytes()
        out.reserveCapacity(32)
        for limb in t { out.append(UInt8(truncatingIfNeeded: limb)); out.append(UInt8(truncatingIfNeeded: limb >> 8)) }
        return out
    }
}
