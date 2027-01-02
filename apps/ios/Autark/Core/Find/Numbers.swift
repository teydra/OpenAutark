// Owns: counting with whole numbers of 256 bits modulo a prime, and the one curve the public relays ask for (secp256k1, 2.1.2027):
// G times a number, for the signature under an event (Event). Android has BigInteger and BouncyCastle for it, Apple's CryptoKit has
// neither, and this app takes no library along. Checked with BIP-340's own test vectors (Tests/CoreTests/FindVectorTests.swift).
// A number is four fields and never an array: every word goes to five relays with a signature for each, on the one thread the
// finding runs on, and with arrays the answer of a PC came too late there.
// Not in constant time, on purpose: the only secrets that come here are made for one event, are thrown away after it, and protect
// nobody's identity. A device key never does.
// Never: a key that lasts, or any other curve (Curve25519 stays with CryptoKit).

/// The number type of everything under `Find`: what two devices need to find each other over public relays.
public enum Find {}

/// Four limbs of 64 bits, the lowest first.
struct Limbs: Equatable {
    var a: UInt64, b: UInt64, c: UInt64, d: UInt64

    init(_ a: UInt64, _ b: UInt64, _ c: UInt64, _ d: UInt64) {
        self.a = a
        self.b = b
        self.c = c
        self.d = d
    }

    static let zero = Limbs(0, 0, 0, 0)

    subscript(_ at: Int) -> UInt64 {
        switch at {
        case 0: return a
        case 1: return b
        case 2: return c
        default: return d
        }
    }
}

extension Find {
    /// The whole numbers below `m`, where `m` = 2^256 - `c`, or half of that. What goes in is below `m`, except into `reduce`.
    struct Mod {
        let m: Limbs
        /// Below 2^192.
        let c: Limbs

        /// The field of secp256k1, and the order of its points.
        static let field = Mod(m: Limbs(0xffff_fffe_ffff_fc2f, .max, .max, .max), c: Limbs(0x1_0000_03d1, 0, 0, 0))
        static let order = Mod(m: Limbs(0xbfd2_5e8c_d036_4141, 0xbaae_dce6_af48_a03b, 0xffff_ffff_ffff_fffe, .max), c: Limbs(0x402d_a173_2fc9_bebf, 0x4551_2319_50b7_5fc4, 1, 0))
        /// 2^255 - 19, the field of Curve25519; twice it is 2^256 - 38.
        static let curve25519 = Mod(m: Limbs(0xffff_ffff_ffff_ffed, .max, .max, 0x7fff_ffff_ffff_ffff), c: Limbs(38, 0, 0, 0))

        static let one = Limbs(1, 0, 0, 0)

        func reduce(_ value: Limbs) -> Limbs {
            var low = value
            while !Mod.less(low, m) { low = Mod.minus(low, m) }
            return low
        }

        func add(_ x: Limbs, _ y: Limbs) -> Limbs {
            let (sum, over) = Mod.plus(x, y)
            return over || !Mod.less(sum, m) ? Mod.minus(sum, m) : sum
        }

        func subtract(_ x: Limbs, _ y: Limbs) -> Limbs {
            let left = Mod.minus(x, y)
            return Mod.less(x, y) ? Mod.plus(left, m).sum : left
        }

        func multiply(_ x: Limbs, _ y: Limbs) -> Limbs {
            let (r0, c0) = Mod.row(.zero, x, y.a)
            let (r1, c1) = Mod.row(Limbs(r0.b, r0.c, r0.d, c0), x, y.b)
            let (r2, c2) = Mod.row(Limbs(r1.b, r1.c, r1.d, c1), x, y.c)
            let (r3, c3) = Mod.row(Limbs(r2.b, r2.c, r2.d, c2), x, y.d)
            var low = Limbs(r0.a, r1.a, r2.a, r3.a), high = Limbs(r3.b, r3.c, r3.d, c3)
            while high != .zero { (low, high) = fold(low, high) }
            return reduce(low)
        }

        /// `low` + 2^256 * `high` as `low` + `c` * `high`, which is the same modulo `m`.
        private func fold(_ low: Limbs, _ high: Limbs) -> (Limbs, Limbs) {
            let (r0, c0) = Mod.row(low, high, c.a)
            if c.b == 0 && c.c == 0 { return (r0, Limbs(c0, 0, 0, 0)) }
            let (r1, c1) = Mod.row(Limbs(r0.b, r0.c, r0.d, c0), high, c.b)
            let (r2, c2) = Mod.row(Limbs(r1.b, r1.c, r1.d, c1), high, c.c)
            return (Limbs(r0.a, r1.a, r2.a, r2.b), Limbs(r2.c, r2.d, c2, 0))
        }

        /// 1 / `x`, as x^(m-2).
        func inverse(_ x: Limbs) -> Limbs {
            let power = Mod.minus(m, Limbs(2, 0, 0, 0))
            var out = Mod.one
            for bit in stride(from: 255, through: 0, by: -1) {
                out = multiply(out, out)
                if Mod.bit(power, bit) { out = multiply(out, x) }
            }
            return out
        }

        // MARK: limbs

        static func bit(_ x: Limbs, _ at: Int) -> Bool { x[at / 64] >> UInt64(at % 64) & 1 == 1 }

        static func less(_ x: Limbs, _ y: Limbs) -> Bool {
            if x.d != y.d { return x.d < y.d }
            if x.c != y.c { return x.c < y.c }
            if x.b != y.b { return x.b < y.b }
            return x.a < y.a
        }

        /// `over`: 2^256 is missing in the sum.
        private static func plus(_ x: Limbs, _ y: Limbs) -> (sum: Limbs, over: Bool) {
            let (a, c0) = x.a.addingReportingOverflow(y.a)
            let (b, c1) = more(x.b, y.b, c0)
            let (c, c2) = more(x.c, y.c, c1)
            let (d, c3) = more(x.d, y.d, c2)
            return (Limbs(a, b, c, d), c3)
        }

        /// Modulo 2^256.
        private static func minus(_ x: Limbs, _ y: Limbs) -> Limbs {
            let (a, c0) = x.a.subtractingReportingOverflow(y.a)
            let (b, c1) = fewer(x.b, y.b, c0)
            let (c, c2) = fewer(x.c, y.c, c1)
            return Limbs(a, b, c, fewer(x.d, y.d, c2).0)
        }

        private static func more(_ x: UInt64, _ y: UInt64, _ carry: Bool) -> (UInt64, Bool) {
            let (one, first) = x.addingReportingOverflow(y)
            let (two, second) = one.addingReportingOverflow(carry ? 1 : 0)
            return (two, first || second)
        }

        private static func fewer(_ x: UInt64, _ y: UInt64, _ borrow: Bool) -> (UInt64, Bool) {
            let (one, first) = x.subtractingReportingOverflow(y)
            let (two, second) = one.subtractingReportingOverflow(borrow ? 1 : 0)
            return (two, first || second)
        }

        /// `to` + `x` * `by`: four limbs, and the fifth.
        private static func row(_ to: Limbs, _ x: Limbs, _ by: UInt64) -> (Limbs, UInt64) {
            let (a, c0) = step(to.a, x.a, by, 0)
            let (b, c1) = step(to.b, x.b, by, c0)
            let (c, c2) = step(to.c, x.c, by, c1)
            let (d, c3) = step(to.d, x.d, by, c2)
            return (Limbs(a, b, c, d), c3)
        }

        /// `to` + `x` * `by` + `carry`, which two limbs always hold.
        private static func step(_ to: UInt64, _ x: UInt64, _ by: UInt64, _ carry: UInt64) -> (UInt64, UInt64) {
            let (high, low) = x.multipliedFullWidth(by: by)
            let (one, first) = low.addingReportingOverflow(to)
            let (two, second) = one.addingReportingOverflow(carry)
            return (two, high + (first ? 1 : 0) + (second ? 1 : 0))
        }

        // MARK: bytes

        /// 32 bytes, the highest first.
        static func limbs(_ bytes: Bytes) -> Limbs {
            func limb(_ from: Int) -> UInt64 { bytes[from..<from + 8].reduce(0) { $0 << 8 | UInt64($1) } }
            return Limbs(limb(24), limb(16), limb(8), limb(0))
        }

        static func bytes(_ limbs: Limbs) -> Bytes {
            (0..<32).map { UInt8(truncatingIfNeeded: limbs[3 - $0 / 8] >> UInt64(56 - 8 * ($0 % 8))) }
        }
    }

    /// secp256k1: y² = x³ + 7.
    enum Curve {
        typealias Point = (x: Limbs, y: Limbs)

        private static let g: Point = (
            Limbs(0x59f2_815b_16f8_1798, 0x029b_fcdb_2dce_28d9, 0x55a0_6295_ce87_0b07, 0x79be_667e_f9dc_bbac),
            Limbs(0x9c47_d08f_fb10_d4b8, 0xfd17_b448_a685_5419, 0x5da4_fbfc_0e11_08a8, 0x483a_da77_26a3_c465))

        /// G times `by`, which is at least 1 and below the order, so no step below can meet G itself, its opposite or nothing.
        static func times(_ by: Limbs) -> Point {
            let f = Mod.field, g = Curve.g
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
