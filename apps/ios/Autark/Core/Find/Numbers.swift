// Owns: counting with whole numbers of 256 bits modulo a prime, and the one curve the public relays ask for (secp256k1, 2.1.2027):
// G times a number, for the signature under an event (Event). Android has BigInteger and BouncyCastle for it, Apple's CryptoKit has
// neither, and this app takes no library along. Checked with BIP-340's own test vectors (Tests/CoreTests/FindVectorTests.swift).
// Not in constant time, on purpose: the only secrets that come here are made for one event, are thrown away after it, and protect
// nobody's identity. A device key never does.
// Never: a key that lasts, or any other curve (Curve25519 stays with CryptoKit).

/// The number type of everything under `Find`: what two devices need to find each other over public relays.
public enum Find {}

/// Four limbs of 64 bits, the lowest first.
typealias Limbs = [UInt64]

extension Find {
    /// The whole numbers below `m`, where `m` = 2^256 - `c`, or a divisor of that.
    struct Mod {
        let m: Limbs
        let c: Limbs

        /// The field of secp256k1, and the order of its points.
        static let field = Mod(m: [0xffff_fffe_ffff_fc2f, .max, .max, .max], c: [0x1_0000_03d1])
        static let order = Mod(m: [0xbfd2_5e8c_d036_4141, 0xbaae_dce6_af48_a03b, 0xffff_ffff_ffff_fffe, .max], c: [0x402d_a173_2fc9_bebf, 0x4551_2319_50b7_5fc4, 1])
        /// 2^255 - 19, the field of Curve25519; twice it is 2^256 - 38.
        static let curve25519 = Mod(m: [0xffff_ffff_ffff_ffed, .max, .max, 0x7fff_ffff_ffff_ffff], c: [38])

        static let one: Limbs = [1, 0, 0, 0]

        func reduce(_ value: Limbs) -> Limbs {
            var low = value
            while low.count > 4 {
                var high = Limbs(low[4...])
                while high.last == 0 { high.removeLast() }
                low = Limbs(low[..<4])
                if !high.isEmpty { low = Mod.plus(low, Mod.times(high, c)) }
            }
            while !Mod.less(low, m) { low = Mod.minus(low, m) }
            return low
        }

        func add(_ a: Limbs, _ b: Limbs) -> Limbs { reduce(Mod.plus(a, b)) }
        func subtract(_ a: Limbs, _ b: Limbs) -> Limbs { reduce(Mod.plus(a, Mod.minus(m, b))) }
        func multiply(_ a: Limbs, _ b: Limbs) -> Limbs { reduce(Mod.times(a, b)) }

        /// 1 / `a`, as a^(m-2).
        func inverse(_ a: Limbs) -> Limbs {
            let power = Mod.minus(m, [2, 0, 0, 0])
            var out = Mod.one
            for bit in stride(from: 255, through: 0, by: -1) {
                out = multiply(out, out)
                if Mod.bit(power, bit) { out = multiply(out, a) }
            }
            return out
        }

        // MARK: limbs

        static func bit(_ a: Limbs, _ at: Int) -> Bool { a[at / 64] >> UInt64(at % 64) & 1 == 1 }

        static func less(_ a: Limbs, _ b: Limbs) -> Bool {
            for i in stride(from: 3, through: 0, by: -1) where a[i] != b[i] { return a[i] < b[i] }
            return false
        }

        /// One limb longer than the longer of both.
        private static func plus(_ a: Limbs, _ b: Limbs) -> Limbs {
            let length = max(a.count, b.count)
            var out = Limbs(repeating: 0, count: length + 1)
            var carry: UInt64 = 0
            for i in 0..<length {
                let (one, first) = (i < a.count ? a[i] : 0).addingReportingOverflow(i < b.count ? b[i] : 0)
                let (two, second) = one.addingReportingOverflow(carry)
                out[i] = two
                carry = (first ? 1 : 0) + (second ? 1 : 0)
            }
            out[length] = carry
            return out
        }

        /// `a` - `b` for four limbs each, `b` not larger than `a`.
        private static func minus(_ a: Limbs, _ b: Limbs) -> Limbs {
            var out = a
            var borrow: UInt64 = 0
            for i in 0..<4 {
                let (one, first) = a[i].subtractingReportingOverflow(b[i])
                let (two, second) = one.subtractingReportingOverflow(borrow)
                out[i] = two
                borrow = (first ? 1 : 0) + (second ? 1 : 0)
            }
            return out
        }

        private static func times(_ a: Limbs, _ b: Limbs) -> Limbs {
            var out = Limbs(repeating: 0, count: a.count + b.count)
            for i in 0..<a.count {
                var carry: UInt64 = 0
                for j in 0..<b.count {
                    let (high, low) = a[i].multipliedFullWidth(by: b[j])
                    let (one, first) = low.addingReportingOverflow(out[i + j])
                    let (two, second) = one.addingReportingOverflow(carry)
                    out[i + j] = two
                    carry = high + (first ? 1 : 0) + (second ? 1 : 0)
                }
                out[i + b.count] = carry
            }
            return out
        }

        // MARK: bytes

        /// 32 bytes, the highest first.
        static func limbs(_ bytes: Bytes) -> Limbs {
            var out = Limbs(repeating: 0, count: 4)
            for i in 0..<32 { out[3 - i / 8] = out[3 - i / 8] << 8 | UInt64(bytes[i]) }
            return out
        }

        static func bytes(_ limbs: Limbs) -> Bytes {
            (0..<32).map { UInt8(truncatingIfNeeded: limbs[3 - $0 / 8] >> UInt64(56 - 8 * ($0 % 8))) }
        }
    }

    /// secp256k1: y² = x³ + 7.
    enum Curve {
        private static let g: (x: Limbs, y: Limbs) = (
            [0x59f2_815b_16f8_1798, 0x029b_fcdb_2dce_28d9, 0x55a0_6295_ce87_0b07, 0x79be_667e_f9dc_bbac],
            [0x9c47_d08f_fb10_d4b8, 0xfd17_b448_a685_5419, 0x5da4_fbfc_0e11_08a8, 0x483a_da77_26a3_c465])

        /// G times `by`, which is at least 1 and below the order, so no step below can meet G itself, its opposite or nothing.
        static func times(_ by: Limbs) -> (x: Limbs, y: Limbs) {
            let f = Mod.field
            var x = g.x, y = g.y, z = Mod.one
            var bit = 255
            while !Mod.bit(by, bit) { bit -= 1 }
            while bit > 0 {
                bit -= 1
                // twice the point
                let a = f.multiply(x, x), b = f.multiply(y, y), c = f.multiply(b, b), side = f.add(x, b)
                let half = f.subtract(f.subtract(f.multiply(side, side), a), c), d = f.add(half, half)
                let e = f.add(f.add(a, a), a), twoC = f.add(c, c), fourC = f.add(twoC, twoC)
                let yz = f.multiply(y, z)
                x = f.subtract(f.multiply(e, e), f.add(d, d))
                y = f.subtract(f.multiply(e, f.subtract(d, x)), f.add(fourC, fourC))
                z = f.add(yz, yz)
                if !Mod.bit(by, bit) { continue }
                // and G
                let zz = f.multiply(z, z)
                let h = f.subtract(f.multiply(g.x, zz), x), r = f.subtract(f.multiply(g.y, f.multiply(z, zz)), y)
                let hh = f.multiply(h, h), hhh = f.multiply(h, hh), v = f.multiply(x, hh)
                x = f.subtract(f.subtract(f.multiply(r, r), hhh), f.add(v, v))
                y = f.subtract(f.multiply(r, f.subtract(v, x)), f.multiply(y, hhh))
                z = f.multiply(z, h)
            }
            let one = f.inverse(z), two = f.multiply(one, one)
            return (f.multiply(x, two), f.multiply(y, f.multiply(two, one)))
        }
    }
}
