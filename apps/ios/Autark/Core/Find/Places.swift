// Owns: addresses as they stand in a message and an SDP (29.12.2026), by the one spelling rule of the PC's find/address.ts, ported from
// apps/android/.../relay/find/Places.java, because the parsers of Node, Java and Swift do not agree on the odd ones: IPv4 is four
// numbers 0-255 without leading zeros; IPv6 is eight groups of 1-4 hex digits, or fewer with one `::`, no dotted end, no zone.
// Never: whether an address can be reached, or whose it is.

extension Find {
    enum Places {
        private static let placePattern = Pattern("(?:\\[([0-9a-fA-F:]+)\\]|([0-9.]+)):([0-9]{1,5})")
        private static let turnPattern = Pattern("turn:([^?]+)\\?transport=(?:udp|tcp)")

        /// 4 or 6 when `text` is an address, else 0.
        static func ip(_ text: String) -> Int {
            if four(text) != nil { return 4 }
            return six(text) != nil ? 6 : 0
        }

        private static func four(_ text: String) -> [Int]? {
            let parts = text.utf8.split(separator: 0x2e, omittingEmptySubsequences: false)
            guard parts.count == 4 else { return nil }
            let numbers = parts.compactMap { part -> Int? in
                guard (1...3).contains(part.count), part.allSatisfy({ $0 >= 48 && $0 <= 57 }), part.count == 1 || part.first != 48 else { return nil }
                let number = part.reduce(0) { $0 * 10 + Int($1) - 48 }
                return number <= 255 ? number : nil
            }
            return numbers.count == 4 ? numbers : nil
        }

        /// The eight groups of an IPv6 address.
        private static func six(_ text: String) -> [Int]? {
            let all = Bytes(text.utf8)
            guard let gap = all.indices.dropLast().first(where: { all[$0] == 0x3a && all[$0 + 1] == 0x3a }) else {
                return groups(all[...]).flatMap { $0.count == 8 ? $0 : nil }
            }
            guard let before = gap == 0 ? [] : groups(all[..<gap]), let after = gap + 2 == all.count ? [] : groups(all[(gap + 2)...]),
                  before.count + after.count <= 7 else { return nil }
            return before + [Int](repeating: 0, count: 8 - before.count - after.count) + after
        }

        private static func groups(_ text: ArraySlice<UInt8>) -> [Int]? {
            let parts = text.split(separator: 0x3a, omittingEmptySubsequences: false)
            let numbers = parts.compactMap { part -> Int? in
                guard (1...4).contains(part.count), part.allSatisfy({ $0 >= 48 && $0 <= 57 || $0 >= 65 && $0 <= 70 || $0 >= 97 && $0 <= 102 }) else { return nil }
                return Int(String(decoding: part, as: UTF8.self), radix: 16)
            }
            return numbers.count == parts.count ? numbers : nil
        }

        /// The port in `text` when it is one from `least` on, in its one right spelling.
        static func port(_ text: String, _ least: Int) -> Int? {
            guard (1...5).contains(text.utf8.count), text.utf8.first != 48, text.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }), let port = Int(text), port >= least, port <= 65_535 else { return nil }
            return port
        }

        /// 4 or 6 when `text` is `ip:port` or `[ip6]:port`, else 0.
        static func place(_ text: String) -> Int {
            guard let match = placePattern.groups(text), port(match[3] ?? "", 1) != nil else { return 0 }
            if let address = match[1] { return six(address) != nil ? 6 : 0 }
            return four(match[2] ?? "") != nil ? 4 : 0
        }

        /// The address and the port of a `place`.
        static func parts(_ place: String) -> (ip: String, port: Int)? {
            guard let match = placePattern.groups(place), let number = port(match[3] ?? "", 1), let address = match[1] ?? match[2], ip(address) != 0 else { return nil }
            return (address, number)
        }

        /// False where a `place` is this device itself, only its own cable, or many at once: nobody is dialed there.
        static func elsewhere(_ place: String) -> Bool {
            guard let ip = parts(place)?.ip else { return false }
            if let all = four(ip) { return elsewhere(all[0], all[1]) }
            guard let all = six(ip) else { return false }
            // `::`, `::1` and an IPv4 address written as IPv6
            if all[..<5].allSatisfy({ $0 == 0 }), all[5] == 0 || all[5] == 0xffff { return elsewhere(all[6] >> 8, all[6] & 255) }
            return all[0] < 0xff00 && all[0] & 0xffc0 != 0xfe80
        }

        /// `ip:port` in a network at home or on this device, and no port of the system's own (the PC's lanSource).
        static func own(_ place: String) -> Bool {
            guard let (ip, port) = parts(place), port >= 1024, let all = four(ip) else { return false }
            let a = all[0], b = all[1]
            return a == 10 || a == 127 || a == 172 && b >= 16 && b <= 31 || a == 192 && b == 168 || a == 169 && b == 254
        }

        private static func elsewhere(_ a: Int, _ b: Int) -> Bool { a != 0 && a != 127 && a < 224 && !(a == 169 && b == 254) }

        /// 4 or 6 when `text` is `turn:<place>?transport=udp` or `=tcp`, else 0.
        static func turn(_ text: String) -> Int { turnPattern.groups(text).map { place($0[1] ?? "") } ?? 0 }
    }
}
