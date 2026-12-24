// Which 32 bytes may stand as a point of Ed25519 in a person's device list (My ID), and which of them lie in the main group, the one all
// ordinary keys and signatures lie in: the desktop's apps/desktop/src/shared/person/keys.ts (isPlain) and main-group.ts. Beside the main
// group there are eight points of small order, and points with one of those added. With a point of small order as "key" anybody can make
// a signature that fits, so it is no key at all. On a point with a small part the libraries do not agree: some compare both sides of a
// signature as they are, some times 8, where the small part is gone; then two devices would keep different lists for good. So
// PersonKey.signed refuses these by itself. CryptoKit offers no arithmetic for it, so the curve stands here (RFC 8032, 5.1).
// All of it is public, so nothing here has to take the same time for every value.
// Owns: these questions, for a point and for the second half of a signature. Never: signs, checks a signature, sees a secret.
import Foundation

enum PersonPoint {
    /// The y of every point of small order: 0, 1, -1 and the two of order 8.
    private static let small = Set([
        "0000000000000000000000000000000000000000000000000000000000000000",
        "0100000000000000000000000000000000000000000000000000000000000000",
        "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
        "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
        "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    ].map(Crypto.fromHex))

    /// Whether these 32 bytes are neither a point of small order nor a second spelling of a point. Whether they are a point at all
    /// shows only when a signature of it is checked.
    static func isPlain(_ point: Bytes) -> Bool {
        guard point.count == 32, Field(point) != nil else { return false }
        return !small.contains(point.dropLast() + [point[31] & 0x7f])
    }

    /// Whether these 32 bytes are a point of the main group. The neutral point is one too: that it is no key, `isPlain` says. The highest
    /// bit is only the sign of x: a point and its mirror image share the answer.
    static func isInMainGroup(_ point: Bytes) -> Bool {
        guard point.count == 32, let y = Field(point), let x = xOf(y) else { return false }
        return timesOrder(Point(x: x, y: y, z: .one, t: x * y)).isNeutral
    }

    /// L, the order of the main group: 2^252 + 27742317777372353535851937790883648493, the highest 64 bits first.
    private static let order: [UInt64] = [0x1000_0000_0000_0000, 0, 0x14de_f9de_a2f7_9cd6, 0x5812_631a_5cf5_d3ed]

    /// Whether these 32 bytes, the lowest first, are a number below L.
    static func isBelowOrder(_ bytes: Bytes) -> Bool {
        guard bytes.count == 32 else { return false }
        for i in 0..<4 {
            let word = (0..<8).reduce(UInt64(0)) { $0 << 8 | UInt64(bytes[31 - 8 * i - $1]) }
            if word != order[i] { return word < order[i] }
        }
        return false
    }

    // MARK: the curve -x^2 + y^2 = 1 + d x^2 y^2

    /// x = `x`/`z`, y = `y`/`z`, x y = `t`/`z`.
    private struct Point {
        let x, y, z, t: Field

        var isNeutral: Bool { x.isZero && (y - z).isZero }

        var doubled: Point {
            let a = x * x
            let b = y * y
            let zz = z * z
            let sum = x + y
            let h = a + b
            let e = h - sum * sum
            let g = a - b
            let f = zz + zz + g
            return Point(x: e * f, y: g * h, z: f * g, t: e * h)
        }

        /// Holds for every two points of the curve, also for a point and itself.
        static func + (p: Point, q: Point) -> Point {
            let a = (p.y - p.x) * (q.y - q.x)
            let b = (p.y + p.x) * (q.y + q.x)
            let c = p.t * q.t * twoD
            let zz = p.z * q.z
            let d = zz + zz
            let e = b - a
            let f = d - c
            let g = d + c
            let h = b + a
            return Point(x: e * f, y: g * h, z: f * g, t: e * h)
        }
    }

    /// L times `point`.
    private static func timesOrder(_ point: Point) -> Point {
        var out = point // the highest bit of L, 2^252
        for bit in (0..<252).reversed() {
            out = out.doubled
            if order[3 - bit / 64] >> UInt64(bit % 64) & 1 == 1 { out = out + point }
        }
        return out
    }

    private static let d = Field(0x34dca135978a3, 0x1a8283b156ebd, 0x5e7a26001c029, 0x739c663a03cbb, 0x52036cee2b6ff)
    private static let twoD = d + d
    /// A square root of -1.
    private static let root = Field(0x61b274a0ea0b0, 0x0d5a5fc8f189d, 0x7ef5e9cbd0c60, 0x78595a6804c9e, 0x2b8324804fc1d)

    /// One of the two x that go with y (the other is -x); nil: there is no such point.
    private static func xOf(_ y: Field) -> Field? {
        let yy = y * y
        let u = yy - .one
        let v = d * yy + .one
        let v3 = v * v * v
        let x = u * v3 * (u * v3 * v3 * v).power252less3
        let square = v * x * x
        if (u - square).isZero { return x }
        return (square + u).isZero ? x * root : nil
    }

    // MARK: numbers modulo p = 2^255 - 19

    /// The sum of the five limbs times 2^0, 2^51, 2^102, 2^153, 2^204. After `*` a limb is hardly above 2^51; one `+` or `-`, or
    /// `-` after `+` on its left, keeps it below 2^54, which is what `*` takes. The right side of `-` is always out of `*` or in shortest form.
    private struct Field {
        private let a, b, c, d, e: UInt64
        private static let mask: UInt64 = (1 << 51) - 1

        static let one = Field(1, 0, 0, 0, 0)

        init(_ a: UInt64, _ b: UInt64, _ c: UInt64, _ d: UInt64, _ e: UInt64) { self.a = a; self.b = b; self.c = c; self.d = d; self.e = e }

        /// 32 bytes, the lowest first, without their highest bit; nil for p and above, a second spelling of a small number.
        init?(_ bytes: Bytes) {
            let w = (0..<4).map { i in (0..<8).reduce(UInt64(0)) { $0 << 8 | UInt64(bytes[8 * i + 7 - $1]) } }
            self.init(w[0] & Field.mask, (w[0] >> 51 | w[1] << 13) & Field.mask, (w[1] >> 38 | w[2] << 26) & Field.mask,
                      (w[2] >> 25 | w[3] << 39) & Field.mask, w[3] >> 12 & Field.mask)
            if b & c & d & e == Field.mask, a >= Field.mask - 18 { return nil }
        }

        static func + (f: Field, g: Field) -> Field { Field(f.a &+ g.a, f.b &+ g.b, f.c &+ g.c, f.d &+ g.d, f.e &+ g.e) }

        /// With 2 p added, so that no limb goes below zero.
        static func - (f: Field, g: Field) -> Field {
            let low: UInt64 = (1 << 52) - 38
            let high: UInt64 = (1 << 52) - 2
            return Field(f.a &+ low &- g.a, f.b &+ high &- g.b, f.c &+ high &- g.c, f.d &+ high &- g.d, f.e &+ high &- g.e)
        }

        /// What leaves the top comes in below 19 times, because 2^255 = 19 modulo p.
        static func * (f: Field, g: Field) -> Field {
            let (b19, c19, d19, e19) = (19 &* g.b, 19 &* g.c, 19 &* g.d, 19 &* g.e)
            var wide = Wide()
            wide.add(f.a, g.a); wide.add(f.b, e19); wide.add(f.c, d19); wide.add(f.d, c19); wide.add(f.e, b19)
            let a = wide.take51()
            wide.add(f.a, g.b); wide.add(f.b, g.a); wide.add(f.c, e19); wide.add(f.d, d19); wide.add(f.e, c19)
            let b = wide.take51()
            wide.add(f.a, g.c); wide.add(f.b, g.b); wide.add(f.c, g.a); wide.add(f.d, e19); wide.add(f.e, d19)
            let c = wide.take51()
            wide.add(f.a, g.d); wide.add(f.b, g.c); wide.add(f.c, g.b); wide.add(f.d, g.a); wide.add(f.e, e19)
            let d = wide.take51()
            wide.add(f.a, g.e); wide.add(f.b, g.d); wide.add(f.c, g.c); wide.add(f.d, g.b); wide.add(f.e, g.a)
            let e = wide.take51()
            let low = a &+ 19 &* wide.low // what is left here is below 2^60
            return Field(low & mask, b &+ low >> 51, c, d, e)
        }

        /// This number `times` times squared.
        private func squared(_ times: Int) -> Field { (0..<times).reduce(self) { out, _ in out * out } }

        /// To the power of 2^252 - 3: 250 ones in binary, then 01.
        var power252less3: Field {
            let ones2 = squared(1) * self
            let ones5 = (ones2.squared(2) * ones2).squared(1) * self
            let ones10 = ones5.squared(5) * ones5
            let ones20 = ones10.squared(10) * ones10
            let ones50 = (ones20.squared(20) * ones20).squared(10) * ones10
            let ones100 = ones50.squared(50) * ones50
            let ones250 = (ones100.squared(100) * ones100).squared(50) * ones50
            return ones250.squared(2) * self
        }

        /// Whether this is 0 modulo p: after `* 1` it is below 2 p, so then it is 0 or p itself.
        var isZero: Bool {
            let f = self * .one
            if f.a | f.b | f.c | f.d | f.e == 0 { return true }
            return f.a == Field.mask - 18 && f.b & f.c & f.d & f.e == Field.mask
        }
    }

    /// The sum of a few products, 128 bits wide.
    private struct Wide {
        private(set) var low: UInt64 = 0
        private var high: UInt64 = 0

        mutating func add(_ x: UInt64, _ y: UInt64) {
            let product = x.multipliedFullWidth(by: y)
            let (sum, over) = low.addingReportingOverflow(product.low)
            low = sum
            high = high &+ product.high &+ (over ? 1 : 0)
        }

        /// Takes the lowest 51 bits off and moves the rest down.
        mutating func take51() -> UInt64 {
            let out = low & ((1 << 51) - 1)
            low = low >> 51 | high << 13
            high = high >> 51
            return out
        }
    }
}
