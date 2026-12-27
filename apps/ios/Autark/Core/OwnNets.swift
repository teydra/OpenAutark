// Owns: this phone's own IPv4 networks, as it names them when it asks another phone for a port (Door): Wi-Fi and cable (en…) and its
// personal hotspot (bridge…). Mobile data (pdp_ip…) and a VPN (utun…, ipsec…) can show a private address too and are never named, nor is
// anything with a name not known here; the self-given 169.254 addresses of a cable to a computer lead to no phone.
// Never: keeps, sends or logs a network, or finds out who else is on it.
import Foundation

/// One IPv4 network, 192.168.1.0/24, and this phone's address in it.
struct Net: Hashable {
    let own: UInt32
    let base: UInt32
    let prefix: Int

    /// The network `address` is in; nil for a prefix no network of a phone has.
    init?(address: UInt32, prefix: Int) {
        guard (8...32).contains(prefix) else { return nil }
        own = address
        base = address & Net.mask(prefix)
        self.prefix = prefix
    }

    var text: String { Net.text(base) + "/\(prefix)" }

    /// True for an address a device can have in here: not the first one, the network's own name, nor the last, which means everybody.
    func contains(_ ip: UInt32) -> Bool {
        let last = base | ~Net.mask(prefix)
        return ip & Net.mask(prefix) == base && (prefix > 30 || (ip != base && ip != last))
    }

    private static func mask(_ prefix: Int) -> UInt32 { UInt32.max << UInt32(32 - prefix) }

    static func text(_ ip: UInt32) -> String { "\(ip >> 24).\(ip >> 16 & 255).\(ip >> 8 & 255).\(ip & 255)" }

    /// `a.b.c.d` in its one plain form, else nil.
    static func ipv4(_ text: Substring) -> UInt32? {
        let parts = text.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return nil }
        var ip: UInt32 = 0
        for part in parts {
            guard let number = UInt8(part), String(number) == part else { return nil }
            ip = ip << 8 | UInt32(number)
        }
        return ip
    }
}

enum OwnNets {
    /// An interface as the system lists it.
    struct Face {
        let name: String
        let address: UInt32
        let mask: UInt32
        let up: Bool
    }

    /// The networks among `faces` another phone may open a port in.
    static func pick(_ faces: [Face]) -> [Net] {
        faces.compactMap { face in
            let prefix = face.mask.nonzeroBitCount
            guard face.up, face.name.hasPrefix("en") || face.name.hasPrefix("bridge"),
                  face.address >> 16 != 0xA9FE, (~face.mask).leadingZeroBitCount == prefix else { return nil }
            return Net(address: face.address, prefix: prefix)
        }
    }

    #if canImport(Darwin)
    /// The networks this phone is in now; none when they can't be read.
    static func now() -> [Net] {
        var first: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&first) == 0 else { return [] }
        defer { freeifaddrs(first) }
        var faces = [Face]()
        var next = first
        while let entry = next?.pointee {
            next = entry.ifa_next
            guard let address = entry.ifa_addr, address.pointee.sa_family == UInt8(AF_INET), let mask = entry.ifa_netmask else { continue }
            let running = Int32(bitPattern: entry.ifa_flags) & (IFF_UP | IFF_RUNNING) == IFF_UP | IFF_RUNNING
            faces.append(Face(name: String(cString: entry.ifa_name), address: number(address), mask: number(mask), up: running))
        }
        return pick(faces)
    }

    private static func number(_ address: UnsafeMutablePointer<sockaddr>) -> UInt32 {
        address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
    }
    #else
    static func now() -> [Net] { [] } // the host tests name their own
    #endif
}
