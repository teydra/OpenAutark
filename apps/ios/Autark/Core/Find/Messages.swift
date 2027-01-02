// Owns: the form of what stands inside the seal (29.12.2026), as the PC's shared/link/find/messages.ts, ported from
// apps/android/.../relay/find/Messages.java: the messages two devices exchange over public relays (hello offer answer meet ask take say
// got old) and the words cut into them. One table drives writing and reading, so nothing goes out that our own reader would drop.
// Strict about what it knows (a field of the wrong form, or null in place of an absent one, drops the message), open about what it does
// not know (other fields are left out).
// Vectors: apps/desktop/test/link-vectors/find-v1.json.
// Never: a repeated `m`, the reader's own `f`, which `n` or `re` is awaited, who may say something under which root, or whether a
// signature holds (Pair, Finder, Rows).

extension Find {
    enum Messages {
        static let version = 1
        /// Seconds a message's `ts` may be away from the reader's clock.
        static let maxAway = 120
        /// Characters of an SDP as it stands in the JSON, where CR and LF take two each.
        static let maxSdp = 5300
        /// Bytes of a word in one piece, and pieces of a word.
        static let piece = 4400, maxPieces = 20, maxWord = piece * maxPieces
        private static let seconds = 9_999_999_999
        /// Every entry a list or chain can hold that still fits a word is far below this; it only bounds the work.
        private static let most = 1000

        /// A message read, or the one word why it is dropped: json, envelope, time, version, kind, field.
        struct Read {
            let message: Fields?
            let refused: String?
            /// The kind named in a message of another version, which may be answered with `old`.
            let t: String?
        }

        // MARK: the form of each value

        private typealias Check = (Value) -> Bool

        private struct Field {
            let name: String
            let optional: Bool
            let check: Check
        }

        private static func must(_ name: String, _ check: @escaping Check) -> Field { Field(name: name, optional: false, check: check) }
        private static func may(_ name: String, _ check: @escaping Check) -> Field { Field(name: name, optional: true, check: check) }

        private static func hex(_ bytes: Int) -> Check { { Strict.isHex($0, bytes) } }
        private static func bytes(_ from: Int, _ to: Int) -> Check { { Strict.b64url($0, from, to) != nil } }
        private static func whole(_ from: Int, _ to: Int) -> Check { { value in value.whole.map { $0 >= from && $0 <= to } ?? false } }
        private static func one(_ of: String...) -> Check { { value in of.contains { .text($0) == value } } }
        private static func letters(_ most: Int) -> Check { { value in value.text.map { $0.utf8.count <= most && Strict.isLetters($0) } ?? false } }
        private static func list(_ from: Int, _ to: Int, _ check: @escaping Check) -> Check {
            { value in value.list.map { $0.count >= from && $0.count <= to && $0.allSatisfy(check) } ?? false }
        }

        /// At most `most` of them, two of them IPv6: with more the largest offer would not fit.
        private static func places(_ most: Int, _ kind: @escaping (String) -> Int) -> Check {
            { value in
                guard let all = value.list, !all.isEmpty, all.count <= most else { return false }
                let kinds = all.map { $0.text.map(kind) ?? 0 }
                return !kinds.contains(0) && kinds.filter { $0 == 6 }.count <= 2
            }
        }

        /// Printable ASCII without `"` and `\`, and line ends: the only two characters that grow in JSON.
        private static func isSdp(_ value: Value) -> Bool {
            guard let text = value.text, !text.isEmpty else { return false }
            return text.utf8.allSatisfy { $0 == 13 || $0 == 10 || $0 >= 0x20 && $0 <= 0x7e && $0 != 0x22 && $0 != 0x5c } && inJson(text) <= maxSdp
        }

        /// The characters an SDP takes in the JSON.
        static func inJson(_ sdp: String) -> Int { sdp.utf8.reduce(0) { $0 + ($1 == 13 || $1 == 10 ? 2 : 1) } }

        static func isObject(_ value: Value) -> Bool { value.object != nil }
        private static func isKey(_ value: Value) -> Bool { PersonKey(value.text) != nil }
        private static func isSig(_ value: Value) -> Bool { PersonSignature(value.text) != nil }
        private static func isName(_ value: Value) -> Bool { value.text.map { !$0.isEmpty && $0.utf16.count <= 80 } ?? false }

        private static let pass = [must("urls", places(6, Places.turn)), must("user", letters(16)), must("word", letters(24)), must("until", whole(0, seconds))]
        /// These keep their form in every later version, or `old` could not be answered.
        private static let envelope = [must("v", whole(1, 0x7fff_ffff)), must("t") { $0.text != nil }, must("m", hex(8)), must("f", hex(8)), must("ts", whole(0, seconds))]
        private static let note = [must("me", isKey), must("them", isKey), must("by", isKey), must("signed", isSig)]
        private static let chain = list(1, 201, isObject), many = list(0, most, isObject), at = places(4, Places.place)

        static func isPass(_ value: Value) -> Bool { value.object.map { fits(pass, $0) } ?? false }

        private static let kinds: [String: [Field]] = [
            "hello": [must("n", hex(16)), must("relays", whole(1, 99)), may("a", at), may("pass", isPass), may("to", hex(8))],
            "offer": [must("to", hex(8)), must("re", hex(16)), must("n", hex(16)), must("sdp", isSdp), may("a", at), may("pass", isPass)],
            "answer": [must("to", hex(8)), must("re", hex(16)), must("sdp", isSdp)],
            "meet": [must("key", isKey)],
            "ask": [must("q", hex(16)), must("rk", bytes(32, 32)), must("kind", one("pc", "phone")), must("want", one("device", "person", "company"))],
            "take": [must("q", hex(16)), must("ak", bytes(32, 32))],
            "say": [must("doc", hex(8)), must("k", whole(0, maxPieces - 1)), must("of", whole(1, maxPieces)), must("b", bytes(1, piece))],
            "got": [must("doc", hex(8))],
            "old": [],
        ]
        private static let words: [String: [Field]] = [
            "row": [must("rows", list(1, Rows.most, isObject))],
            "point": [must("y", bytes(32, 32))],
            "who": [must("y", bytes(32, 32)), must("proof", bytes(32, 32)), must("id", isKey), must("key", isKey), must("sig", isSig), must("chain", chain)],
            "mine": [must("proof", bytes(32, 32)), must("key", isKey), must("sig", isSig), may("name", isName), may("joinSig", isSig), may("dev", isObject),
                     may("id", isKey), may("chain", chain)],
            "done": [may("name", isName), may("dev", isObject), may("list", list(1, most, isObject)), may("note") { $0.object.map { fits(note, $0) } ?? false },
                     may("grant", bytes(16, maxWord))],
            "no": [must("why", one("wrong", "declined", "ended", "busy"))],
            "text": [must("msg", isObject)],
            "list": [must("list", list(1, most, isObject))],
            "gone": [must("entry", isObject), may("vouched", many), may("words", many), may("rows", many), may("told", list(0, most) { $0.text != nil })],
            "wake": [must("body", isObject)],
            "closed": [],
        ]

        private static func fits(_ shape: [Field], _ value: Fields) -> Bool {
            shape.allSatisfy { field in value[field.name].map(field.check) ?? field.optional }
        }

        /// Adds the fields of `shape` in its order; what it does not name stays behind.
        private static func only(_ shape: [Field], of value: Fields, after: Fields = Fields()) -> Fields {
            var out = after
            for field in shape {
                guard let one = value[field.name] else { continue }
                out[field.name] = field.name == "pass" ? one.object.map { .object(only(pass, of: $0)) } : one
            }
            return out
        }

        private static func bodyFits(_ shape: [Field], _ t: String, _ value: Fields) -> Bool {
            guard fits(shape, value) else { return false }
            guard t == "say", let k = value["k"]?.whole, let of = value["of"]?.whole else { return true }
            return k < of && (k == of - 1 || Strict.b64url(value["b"], piece, piece) != nil) // every piece but the last is full
        }

        // MARK: messages

        /// The JSON bytes of a message. Throws when a field does not have its form: a mistake of ours, never of the other side.
        static func write(_ message: Fields) throws -> Bytes {
            guard let t = message["t"]?.text, let shape = kinds[t], fits(envelope, message), message["v"] == .whole(version), bodyFits(shape, t, message) else {
                throw AutarkError("not a message: \(message["t"]?.text ?? "")")
            }
            let json = Crypto.utf8(try Strict.write(.object(only(shape, of: message, after: only(envelope, of: message)))))
            if json.count > Roots.maxJson { throw AutarkError("a message holds at most \(Roots.maxJson) bytes") }
            return json
        }

        /// A message from outside. `now`: the reader's clock in seconds; nil on the same Wi-Fi, where `ts` is not checked.
        static func read(_ json: Bytes, now: Int?) -> Read {
            guard let value = Strict.object(json) else { return Read(message: nil, refused: "json", t: nil) }
            guard fits(envelope, value), let t = value["t"]?.text, let ts = value["ts"]?.whole else { return Read(message: nil, refused: "envelope", t: nil) }
            func no(_ why: String) -> Read { Read(message: nil, refused: why, t: t) }
            if let now = now, abs(ts - now) > maxAway { return no("time") }
            if value["v"] != .whole(version), t != "old" { return no("version") }
            guard let shape = kinds[t] else { return no("kind") }
            if !bodyFits(shape, t, value) { return no("field") }
            return Read(message: only(shape, of: value, after: only(envelope, of: value)), refused: nil, t: t)
        }

        // MARK: words

        /// The JSON bytes of a word. Throws when a field does not have its form or it is longer than 20 pieces.
        static func writeWord(_ word: Fields) throws -> Bytes {
            guard let w = word["w"]?.text, let shape = words[w], fits(shape, word) else { throw AutarkError("not a word: \(word["w"]?.text ?? "")") }
            let json = Crypto.utf8(try Strict.write(.object(only(shape, of: word, after: Fields(("w", .text(w)))))))
            if json.count > maxWord { throw AutarkError("a word holds at most \(maxWord) bytes") }
            return json
        }

        /// A whole word from outside; nil: another kind or a wrong form. Its `got` goes out all the same: it speaks for the pieces.
        static func readWord(_ json: Bytes) -> Fields? {
            guard json.count <= maxWord, let value = Strict.object(json), let w = value["w"]?.text, let shape = words[w], fits(shape, value) else { return nil }
            return only(shape, of: value, after: Fields(("w", .text(w))))
        }

        /// A word cut into the bodies of its `say` messages: every piece but the last holds exactly `piece` bytes.
        static func cut(_ json: Bytes, _ doc: String) throws -> [Fields] {
            if json.isEmpty || json.count > maxWord { throw AutarkError("a word holds 1 to \(maxWord) bytes") }
            let of = (json.count + piece - 1) / piece
            return (0..<of).map { k in
                Fields(("t", "say"), ("doc", .text(doc)), ("k", .whole(k)), ("of", .whole(of)), ("b", .text(Crypto.b64url(Bytes(json[(k * piece)..<min(json.count, (k + 1) * piece)])))))
            }
        }
    }
}
