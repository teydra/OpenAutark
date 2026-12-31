// One complete, data-only offer/answer. Rebuild both directions: the only field
// crossing into libwebrtc from the server is the validated direct description.
import Foundation
#if canImport(Darwin)
import Darwin
#else
import Glibc
#endif

public protocol DirectDialer: AnyObject {
    /// `within`: the seconds the channel has to open once both descriptions are there. NoDirectPath: it did not.
    func dial(_ fp: String, pairing: Bool, within: TimeInterval, exchange: (String) throws -> String) throws -> LinkPipe
}

/// Both sides had each other's description, but no channel opened. Nothing was said over it, so another try repeats nothing.
public struct NoDirectPath: Error {
    public init() {}
}

enum DirectSDP {
    private static let bad = AutarkError("Expected a direct data channel.")

    static func allowed(_ host: String) -> Bool {
        var bytes = Bytes(repeating: 0, count: 16)
        func v4(_ a: UInt8, _ b: UInt8) -> Bool {
            a != 0 && a != 127 && a < 224 && !(a == 169 && b == 254)
        }
        guard !host.utf8.contains(0) else { return false }
        if inet_pton(AF_INET, host, &bytes) == 1 { return v4(bytes[0], bytes[1]) }
        guard inet_pton(AF_INET6, host, &bytes) == 1 else { return false }
        if bytes.prefix(10).allSatisfy({ $0 == 0 }), bytes[10] == 255, bytes[11] == 255 {
            return v4(bytes[12], bytes[13])
        }
        return bytes[0] != 255 && !(bytes[0] == 254 && bytes[1] & 192 == 128)
            && !bytes.prefix(12).allSatisfy { $0 == 0 }
            && !bytes.starts(with: [0, 100, 255, 155, 0, 0, 0, 0, 0, 0, 0, 0])
    }

    static func parse(_ raw: String, offer: Bool) throws -> String {
        func matches(_ s: String, _ pattern: String) -> Bool {
            s.range(of: "^(" + pattern + ")$", options: .regularExpression) != nil
        }
        guard raw.utf8.count <= 14 * 1024 else { throw bad }
        let plain = raw.replacingOccurrences(of: "\r\n", with: "\n")
        guard plain.utf8.allSatisfy({ $0 == 10 || (32...126).contains($0) }) else { throw bad }
        var lines = plain.components(separatedBy: "\n")
        if lines.last == "" { lines.removeLast() }
        guard (7...56).contains(lines.count), lines[0] == "v=0",
              matches(lines[1], #"o=- [0-9]{1,20} [0-9]{1,10} IN IP4 (0\.0\.0\.0|127\.0\.0\.1)"#),
              lines[2] == "s=-", lines[3] == "t=0 0" else { throw bad }
        var i = 4
        while i < lines.count && matches(lines[i], #"a=(group:BUNDLE 0|extmap-allow-mixed|msid-semantic: *WMS( \*)?)"#) { i += 1 }
        guard i + 1 < lines.count, matches(lines[i], "m=application [1-9][0-9]{0,4} UDP/DTLS/SCTP webrtc-datachannel"),
              matches(lines[i + 1], "c=IN IP[46] [0-9a-fA-F:.]{2,45}") else { throw bad }
        var fields = [String: String](), candidates = [String]()
        for line in lines.dropFirst(i + 2) {
            if matches(line, "a=end-of-candidates|a=ice-options:trickle( renomination)?") { continue }
            if line.hasPrefix("a=candidate:") {
                guard line.count <= 512, candidates.count < 32 else { throw bad }
                let p = line.components(separatedBy: " ")
                guard p.count >= 8, matches(p[0], "a=candidate:[A-Fa-f0-9]{1,32}"), p[1] == "1",
                      p[2].lowercased() == "udp", matches(p[3], "[1-9][0-9]{0,9}"), Int32(p[3]) != nil,
                      matches(p[5], "[1-9][0-9]{0,4}"), p[6] == "typ", ["host", "srflx"].contains(p[7]) else { throw bad }
                guard let port = UInt16(p[5]), port >= 1024, allowed(p[4]) else { continue }
                candidates.append(p.prefix(8).joined(separator: " "))
                continue
            }
            guard matches(line, "a=(mid:0|sctp-port:5000|ice-ufrag:[a-zA-Z0-9+/]{4,16}|ice-pwd:[a-zA-Z0-9+/]{22,32}"
                          + "|fingerprint:sha-256 ([A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}|setup:(actpass|active|passive)|max-message-size:[0-9]{1,9})"),
                  let end = line.firstIndex(of: ":"), fields.updateValue(line, forKey: String(line[..<end])) == nil else { throw bad }
        }
        guard !candidates.isEmpty, (fields["a=setup"] == "a=setup:actpass") == offer else { throw bad }
        var out = ["v=0", lines[1], "s=-", "t=0 0", "a=group:BUNDLE 0",
                   "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0"]
        for name in ["mid", "ice-ufrag", "ice-pwd", "fingerprint", "setup", "sctp-port"] {
            guard let field = fields["a=" + name] else { throw bad }
            out.append(field)
        }
        if let size = fields["a=max-message-size"] { out.append(size) }
        return (out + candidates + ["a=end-of-candidates", ""]).joined(separator: "\r\n")
    }
}
