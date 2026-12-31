// Owns: why a link ended, as one of a few fixed kinds for this phone's log (the log said only that a channel had ended, so a phone whose
// own network went away read like a fault of the link). Ported from relay/Ended.java.
// Never: hands on the system's text or what the other side wrote – either may hold an address.
import Foundation
#if canImport(os)
import os
#endif

enum Ended {
    /// This phone ended it: another way took over, its device was let go, or the connection stopped.
    static let here = "closed here"
    /// Nothing answered a ping.
    static let silent = "no answer"
    static let unsent = "send failed"
    /// What no Autark sends: too large, out of order, or not opened by the channel's key.
    static let broken = "broken frame"

    /// The kind of a socket's reason; "connection lost" for the system's own words (they come in the phone's language).
    static func kind(_ reason: String?) -> String {
        switch reason ?? "" {
        case "closed": return here
        case "killed": return silent
        case "ended": return "connection ended"
        case let said where [silent, unsent, broken].contains(said): return said
        case let said where said.hasPrefix("closed by the server (") && said.hasSuffix(")"):
            let code = said.dropFirst(22).dropLast()
            return (1...5).contains(code.count) && code.allSatisfy { $0.isASCII && $0.isNumber } ? "closed by the other side (\(code))" : "connection lost"
        default: return "connection lost"
        }
    }

    /// The meeting server ended this one tunnel: its code (closed, quota, off, slow, forbidden) when it is a plain word.
    static func server(_ code: String?) -> String {
        guard let code, (1...20).contains(code.count), code.allSatisfy({ $0 == "-" || ("a"..."z").contains($0) }) else { return "meeting server: no code" }
        return "meeting server: " + code
    }

    /// The link to the meeting server ended, of this `kind`, and every tunnel in it.
    static func link(_ kind: String) -> String { "meeting server link: " + kind }
}
/// Where those kinds are written: the device's own log (Console.app beside a Mac; nothing is sent). A line holds fixed words, numbers and a
/// PC's place in the phone's list – no name, key or address.
public enum LinkLog {
    #if canImport(os)
    private static let log = Logger(subsystem: "com.teydralab.autark", category: "link")
    public static func write(_ line: String) { log.notice("\(line, privacy: .public)") }
    #else
    public static func write(_ line: String) {}
    #endif
}
