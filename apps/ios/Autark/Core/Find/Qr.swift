// Owns: the text of a QR code that pairs without our server (29.12.2026), read and written byte for byte as the PC's find/links.ts,
// ported from apps/android/.../relay/find/Qr.java:
//   https://openautark.com/my-id/#id2.<91 characters>.id   68 bytes: version 2 | purpose | fingerprint of the showing device's key (32)
//   | value (16) | three local addresses, IPv4 and port (6 each); places not used are zeros, at the end
// A company's begins with https://openautark.com/pair/#id2.: the phone's own camera opens the app with that address. It is read under
// either; a device's or a friend's stands under /my-id/ alone. An older device still shows `#id1.`: that one is read elsewhere.
// Bytes: apps/desktop/test/link-vectors/find-v1.json, `qr`.
// Never: whether a value is still open, or who may come in.

extension Find {
    /// What a pairing is for; its name on the wire.
    enum Want: String, CaseIterable {
        case device, person, company
    }

    struct Qr: Equatable {
        /// What the code of a device or a friend begins with, and a company's.
        static let start = "https://openautark.com/my-id/#id2.", companyStart = "https://openautark.com/pair/#id2."
        static let mostPlaces = 3
        private static let end = ".id"
        private static let version: UInt8 = 2, bytes = 68, fingerprintAt = 2, valueAt = 34, placesAt = 50, placeBytes = 6, leastPort = 1024

        let want: Want
        /// SHA-256 of the showing device's Ed25519 key.
        let fingerprint: Bytes
        /// The 16 secret bytes.
        let value: Bytes
        /// `ip:port`, IPv4: where the showing device takes /pair in its own network.
        let at: [String]

        /// nil for anything read() would not give back.
        init?(want: Want, fingerprint: Bytes, value: Bytes, at: [String]) {
            guard fingerprint.count == 32, value.count == 16, at.count <= Qr.mostPlaces, at.allSatisfy(Qr.fits) else { return nil }
            self.want = want
            self.fingerprint = fingerprint
            self.value = value
            self.at = at
        }

        /// Those of them a code has room for.
        static func places(_ of: [String]) -> [String] { Array(of.filter(fits).prefix(mostPlaces)) }

        private static func fits(_ place: String) -> Bool { Places.place(place) == 4 && (Places.parts(place)?.port ?? 0) >= leastPort }

        var text: String {
            var out = [Qr.version, UInt8(Want.allCases.firstIndex(of: want)! + 1)] + fingerprint + value
            for place in at {
                let numbers = place.split(whereSeparator: { $0 == "." || $0 == ":" }).compactMap { Int($0) }
                out += numbers[..<4].map { UInt8($0) } + [UInt8(numbers[4] >> 8), UInt8(numbers[4] & 255)]
            }
            out += Bytes(repeating: 0, count: Qr.bytes - out.count)
            return (want == .company ? Qr.companyStart : Qr.start) + Crypto.b64url(out) + Qr.end
        }

        /// Whether a text begins as such a code does: it is one, or one that is not all there.
        static func begins(_ text: String) -> Bool { text.utf8.starts(with: start.utf8) || text.utf8.starts(with: companyStart.utf8) }

        /// nil: this is no such code.
        static func read(_ text: String) -> Qr? {
            guard begins(text) else { return nil }
            let company = text.utf8.starts(with: companyStart.utf8)
            let rest = Bytes(text.utf8.dropFirst((company ? companyStart : start).utf8.count)), tail = Bytes(end.utf8)
            guard rest.count >= tail.count, Bytes(rest.suffix(tail.count)) == tail,
                  let all = Strict.b64url(.text(Crypto.string(Bytes(rest.dropLast(tail.count)))), bytes, bytes),
                  all[0] == version, all[1] >= 1, Int(all[1]) <= Want.allCases.count else { return nil }
            let want = Want.allCases[Int(all[1]) - 1]
            if company, want != .company { return nil }
            var at: [String] = []
            var ended = false
            for from in stride(from: placesAt, to: bytes, by: placeBytes) {
                let place = all[from..<(from + placeBytes)].map { Int($0) }
                if place.allSatisfy({ $0 == 0 }) { ended = true; continue }
                if ended { return nil }
                at.append("\(place[0]).\(place[1]).\(place[2]).\(place[3]):\(place[4] << 8 | place[5])")
            }
            return Qr(want: want, fingerprint: Bytes(all[fingerprintAt..<valueAt]), value: Bytes(all[valueAt..<placesAt]), at: at)
        }
    }
}
