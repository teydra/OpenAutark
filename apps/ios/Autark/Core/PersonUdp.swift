// The sockets My ID asks its own network with (PersonNear), and the addresses it asks. An iPhone app may not send to all devices of a network at
// once, nor hear what is sent to all: both need a permission that Apple gives on request only (Apple's technote TN3179). It may ask one address
// after the other, once the person allowed it the local network. So the question goes to each address of the network this phone is in.
// Owns: those sockets, and the list of addresses. Never: what is said and whom it is believed (PersonNear), a socket for a connection, the
// network of the mobile provider or of a VPN.
import Foundation
#if canImport(Darwin)
import Darwin
private let sockDgram = SOCK_DGRAM
#else
import Glibc
private let sockDgram = Int32(SOCK_DGRAM.rawValue)
#endif

// The C functions under names nothing below can shadow.
private func closeFd(_ fd: Int32) { _ = close(fd) }
private func bindFd(_ fd: Int32, _ address: UnsafePointer<sockaddr>, _ length: socklen_t) -> Int32 { bind(fd, address, length) }

final class PersonUdp: PersonAir {
    /// Messages taken from a socket in one go; what is left comes right after.
    private static let atOnce = 64

    private let own: Int32
    private let all: Int32?
    private var ends = [() -> Void]()

    /// `all`: the port every device has, for one that answers questions; when it is taken, what is left still works. nil: no socket at all.
    /// `heard` is called on the queue, and all of this is used there only.
    init?(_ queue: PersonQueue, all port: Int? = nil, bind address: String? = nil, heard: @escaping (Bytes, PersonAt) -> Void) {
        guard let own = PersonUdp.opened(0, address) else { return nil }
        self.own = own
        all = port.flatMap { PersonUdp.opened($0, address) }
        for fd in [own, all].compactMap({ $0 }) {
            ends.append(queue.reads(fd, { for _ in 0..<PersonUdp.atOnce { guard let (bytes, from) = PersonUdp.next(fd) else { return }; heard(bytes, from) } }) { closeFd(fd) })
        }
    }

    deinit { close() }

    func say(_ message: Bytes, to: PersonAt, fromAll: Bool) {
        guard !ends.isEmpty, let fd = fromAll ? all : own, var there = PersonUdp.place(to.address, to.port) else { return }
        _ = message.withUnsafeBytes { bytes in
            withUnsafePointer(to: &there) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                sendto(fd, bytes.baseAddress, bytes.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            } }
        }
    }

    func close() {
        let all = ends
        ends = []
        for end in all { end() }
    }

    /// The port of its own (tests).
    var port: Int? { PersonUdp.port(own) }

    // MARK: the C side

    private static func place(_ address: String?, _ port: Int) -> sockaddr_in? {
        var out = sockaddr_in()
        out.sin_family = sa_family_t(AF_INET)
        out.sin_port = UInt16(port).bigEndian
        if let address = address, inet_pton(AF_INET, address, &out.sin_addr) != 1 { return nil }
        return out
    }

    private static func opened(_ port: Int, _ address: String?) -> Int32? {
        guard var here = place(address, port) else { return nil }
        let fd = socket(AF_INET, sockDgram, 0)
        if fd < 0 { return nil }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        let bound = withUnsafePointer(to: &here) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bindFd(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        if bound != 0 || fcntl(fd, F_SETFL, O_NONBLOCK) < 0 { closeFd(fd); return nil }
        return fd
    }

    private static func port(_ fd: Int32) -> Int? {
        var here = sockaddr_in()
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let result = withUnsafeMutablePointer(to: &here) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &length) } }
        return result == 0 ? Int(UInt16(bigEndian: here.sin_port)) : nil
    }

    /// The next message, or nil when there is none. One that is too long is cut off a byte behind the limit, so it is seen that it was too long.
    private static func next(_ fd: Int32) -> (Bytes, PersonAt)? {
        var buffer = Bytes(repeating: 0, count: PersonNear.longest + 1)
        var from = sockaddr_in()
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let got = buffer.withUnsafeMutableBytes { bytes in
            withUnsafeMutablePointer(to: &from) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { recvfrom(fd, bytes.baseAddress, bytes.count, 0, $0, &length) } }
        }
        if got < 0 { return nil }
        return (Bytes(buffer[0..<got]), PersonAt(address: PersonNetwork.text(UInt32(bigEndian: from.sin_addr.s_addr)), port: Int(UInt16(bigEndian: from.sin_port))))
    }
}

/// The networks this device is in, and whom to ask there.
enum PersonNetwork {
    struct Own: Equatable {
        let name: String
        let address: UInt32
        let mask: UInt32
    }

    /// Networks asked at once: Wi-Fi, a cable, and the one this phone makes itself.
    static let most = 3

    /// Each address beside this device's own, at most the 254 it shares the first three numbers with.
    static func around(_ all: [Own]) -> [String] {
        var out = [String](), seen = Set<UInt32>()
        let nets = all.filter { ($0.name.hasPrefix("en") || $0.name.hasPrefix("bridge")) && PersonAt(address: text($0.address), port: PersonNear.port).isHere }
        for net in nets.prefix(most) {
            let mask = net.mask | 0xffff_ff00, first = net.address & mask, last = first | ~mask
            guard last - first >= 2 else { continue }
            for address in (first + 1)..<last where address != net.address && seen.insert(address).inserted { out.append(text(address)) }
        }
        return out
    }

    static func text(_ address: UInt32) -> String { [24, 16, 8, 0].map { String((address >> UInt32($0)) & 0xff) }.joined(separator: ".") }

    /// The networks right now.
    static func now() -> [Own] {
        var first: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&first) == 0 else { return [] }
        defer { freeifaddrs(first) }
        var out = [Own](), next = first
        while let one = next?.pointee {
            next = one.ifa_next
            guard let address = one.ifa_addr, Int32(address.pointee.sa_family) == AF_INET, let mask = one.ifa_netmask else { continue }
            out.append(Own(name: String(cString: one.ifa_name), address: number(address), mask: number(mask)))
        }
        return out
    }

    private static func number(_ at: UnsafeMutablePointer<sockaddr>) -> UInt32 {
        UInt32(bigEndian: UnsafeRawPointer(at).loadUnaligned(as: sockaddr_in.self).sin_addr.s_addr)
    }
}
