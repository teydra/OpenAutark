// Owns: which SDP from the other side is taken before WebRTC sees it (29.12.2026), as the PC's shared/link/sdp-check.ts, ported from
// apps/android/.../relay/find/SdpCheck.java: only the lines of one plain data channel, only addresses and no names, at most 16
// candidates and 5,300 characters, and everything written new, so nothing but checked values reaches the native parser. `typ relay` only
// in try 2, and only in the made-up ranges our own passing PC hands out: behind them nothing outside that PC can be reached. DirectSDP
// does the same for the way through our server, with that way's larger limits.
// Vectors: apps/desktop/test/link-vectors/find-v1.json, `sdp`.
// Never: WebRTC, which try runs, or whose fingerprint it is.

extension Find {
    enum SdpCheck {
        static let maxCandidates = 16
        private static let ip = "[a-fA-F0-9:.]{2,45}"
        private static let candidate = Pattern("a=candidate:([a-fA-F0-9]{1,32}) 1 (?:udp|UDP) ([1-9][0-9]{0,9}) (" + ip + ") ([0-9]{1,5}) typ (host|srflx|relay)"
            + "(?: raddr (" + ip + ") rport ([0-9]{1,5}))?(?: generation 0)?(?: ufrag ([A-Za-z0-9+/]{4,16}))?(?: network-id [0-9]{1,5})?(?: network-cost [0-9]{1,4})?")
        private static let origin = Pattern("o=- [0-9]{1,20} [0-9]{1,10} IN IP4 (?:0\\.0\\.0\\.0|127\\.0\\.0\\.1)")
        private static let media = Pattern("m=application ([0-9]{1,5}) UDP/DTLS/SCTP webrtc-datachannel")
        private static let connection = Pattern("c=IN IP([46]) ([^ ]{2,45})")
        private static let madeUp = Pattern("(?:192\\.0\\.2|198\\.51\\.100|203\\.0\\.113)\\..*")
        private static let field = Pattern("a=(end-of-candidates|mid:0|sctp-port:5000|ice-options:trickle(?: renomination)?|ice-ufrag:[a-zA-Z0-9+/]{4,16}|ice-pwd:[a-zA-Z0-9+/]{22,32}"
            + "|fingerprint:sha-256 (?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}|setup:(?:actpass|active|passive)|max-message-size:[0-9]{1,9})")
        private static let needed = ["mid", "ice-ufrag", "ice-pwd", "fingerprint", "setup", "sctp-port"]
        private static let begins = "a=candidate:"

        /// Cut at CR LF or LF alone. By bytes: for Swift, CR LF is one character.
        private static func cut(_ text: String) -> [String] {
            text.utf8.split(separator: 10, omittingEmptySubsequences: false).enumerated().map { i, line in
                String(decoding: line.last == 13 ? line.dropLast() : line, as: UTF8.self)
            }
        }

        /// The SDP written new from its checked values, or nil. `attempt`: 1 direct, 2 through a passing PC.
        static func check(_ text: String, offer: Bool, attempt: Int) -> String? {
            guard Messages.inJson(text) <= Messages.maxSdp, text.utf8.allSatisfy({ $0 >= 0x20 && $0 <= 0x7e || $0 == 13 || $0 == 10 }) else { return nil }
            if text.utf8.last == 13 { return nil } // the last line has no LF, so its CR belongs to it
            var lines = cut(text)
            if lines.last == "" { lines.removeLast() } // one line end at the end is none too many
            if lines.contains(where: { $0.utf8.contains(13) }) { return nil }
            guard lines.count >= 6, lines[0] == "v=0", origin.fits(lines[1]), lines[2] == "s=-", lines[3] == "t=0 0" else { return nil }
            var optional: Set = ["a=group:BUNDLE 0", "a=extmap-allow-mixed", "a=msid-semantic:WMS *", "a=msid-semantic: WMS"]
            var at = 4
            while at < lines.count, optional.remove(lines[at]) != nil { at += 1 }
            guard at + 2 <= lines.count, let port = media.groups(lines[at])?[1], Places.port(port, 1) != nil,
                  let address = connection.groups(lines[at + 1]), Places.ip(address[2] ?? "") == Int(address[1] ?? "") else { return nil }
            var fields: [String: String] = [:]
            var candidates: [String] = []
            for line in lines[(at + 2)...] {
                if line.hasPrefix(begins) { candidates.append(line); continue }
                guard let name = field.groups(line)?[1]?.split(separator: ":", maxSplits: 1).first.map(String.init), fields.updateValue(line, forKey: name) == nil else { return nil }
            }
            guard !candidates.isEmpty, candidates.count <= maxCandidates, needed.allSatisfy({ fields[$0] != nil }),
                  (fields["setup"] == "a=setup:actpass") == offer, let ufrag = fields["ice-ufrag"]?.dropFirst("a=ice-ufrag:".count) else { return nil }
            var out = ["v=0", lines[1], "s=-", "t=0 0", "a=group:BUNDLE 0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0"]
            out += needed.compactMap { fields[$0] }
            if let size = fields["max-message-size"] { out.append(size) }
            for line in candidates {
                guard let clean = written(line, String(ufrag), attempt) else { return nil }
                out.append(clean)
            }
            out.append("a=end-of-candidates")
            return out.joined(separator: "\r\n") + "\r\n"
        }

        private static func written(_ line: String, _ ufrag: String, _ attempt: Int) -> String? {
            guard let match = candidate.groups(line), let foundation = match[1], let priority = match[2].flatMap({ Int($0) }), let address = match[3], let port = match[4], let kind = match[5],
                  Places.ip(address) != 0, Places.port(port, 1024) != nil, priority <= 0x7fff_ffff else { return nil }
            if let named = match[8], named != ufrag { return nil }
            if kind == "relay", attempt != 2 || !madeUp.fits(address) { return nil }
            let out = begins + "\(foundation) 1 udp \(priority) \(address) \(port) typ \(kind)"
            guard let related = match[6], let relatedPort = match[7].flatMap({ Int($0) }) else { return out }
            if kind == "host" || Places.ip(related) == 0 || relatedPort > 65_535 { return nil }
            return out + " raddr \(related) rport \(relatedPort)"
        }

        /// Our own SDP as it goes out: the strict form, cut to what a message holds. Of too many candidates those with the highest priority
        /// stay, but one that a STUN server saw always does: without it nobody outside the own network gets through. nil: nothing left to send.
        static func own(_ sdp: String, offer: Bool, attempt: Int) -> String? {
            var head: [String] = []
            var found: [(line: String, weight: Int)] = []
            for line in cut(sdp) where !line.isEmpty {
                if !line.hasPrefix(begins) { head.append(line); continue }
                guard let match = candidate.groups(line), Places.ip(match[3] ?? "") != 0, Places.port(match[4] ?? "", 1024) != nil, let priority = Int(match[2] ?? "") else { continue }
                found.append((line, match[5] == "host" ? priority : priority + 1 << 33))
            }
            // equal ones keep their order: Swift does not promise that of its sort
            let ordered = found.enumerated().sorted { ($1.element.weight, $0.offset) < ($0.element.weight, $1.offset) }.map { $0.element.line }
            for most in stride(from: min(maxCandidates, ordered.count), to: 0, by: -1) {
                let text = (head + ordered[..<most]).joined(separator: "\r\n") + "\r\n"
                if let clean = check(text, offer: offer, attempt: attempt), Messages.inJson(clean) <= maxOwn { return clean }
            }
            return nil
        }

        /// What our own SDP may take, so that `a` and the envelope beside it stay within the longest message as well.
        private static let maxOwn = 5200
    }
}
