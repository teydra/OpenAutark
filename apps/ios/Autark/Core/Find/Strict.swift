// Owns: texts as the messages between two devices over public relays need them (29.12.2026), ported from
// apps/android/.../relay/find/Strict.java: one right spelling of hex, base64 and base64url, strict UTF-8, and JSON that takes nothing
// JSON does not allow, keeps the order of an object's fields, tells whole numbers from others and writes without escapes that are not
// needed, or the sizes of find-v1.json would not hold. Json and Crypto.fromB64url read more loosely, for what comes from our own PC.
// Half of a surrogate pair (\ud800), which a Swift text cannot hold, becomes U+FFFD; no word of ours has one.
// Never: what a field means (Messages).
import Foundation

extension Find {
    /// A JSON value.
    enum Value: Equatable, ExpressibleByStringLiteral, ExpressibleByIntegerLiteral, ExpressibleByBooleanLiteral {
        case null, flag(Bool), whole(Int), part(Double), text(String), list([Value]), object(Fields)

        init(stringLiteral value: String) { self = .text(value) }
        init(integerLiteral value: Int) { self = .whole(value) }
        init(booleanLiteral value: Bool) { self = .flag(value) }

        var text: String? { if case .text(let text) = self { return text } else { return nil } }
        var whole: Int? { if case .whole(let whole) = self { return whole } else { return nil } }
        var flag: Bool? { if case .flag(let flag) = self { return flag } else { return nil } }
        var list: [Value]? { if case .list(let list) = self { return list } else { return nil } }
        var object: Fields? { if case .object(let object) = self { return object } else { return nil } }

        static func == (a: Value, b: Value) -> Bool {
            switch (a, b) {
            case (.null, .null): return true
            case (.flag(let a), .flag(let b)): return a == b
            case (.whole(let a), .whole(let b)): return a == b
            case (.part(let a), .part(let b)): return a == b
            case (.text(let a), .text(let b)): return a.utf8.elementsEqual(b.utf8)
            case (.list(let a), .list(let b)): return a == b
            case (.object(let a), .object(let b)): return a == b
            default: return false
            }
        }

        /// As the rest of the core holds JSON (Json).
        var any: Any {
            switch self {
            case .null: return NSNull()
            case .flag(let flag): return flag
            case .whole(let whole): return Double(whole)
            case .part(let part): return part
            case .text(let text): return text
            case .list(let list): return list.map { $0.any }
            case .object(let fields): return fields.any
            }
        }

        /// What Json holds, as a value with its fields in the order of their names.
        init(any: Any?) {
            switch any {
            case let text as String: self = .text(text)
            case let flag as Bool: self = .flag(flag)
            case let whole as Int: self = .whole(whole)
            case let whole as Int64: self = .whole(Int(whole))
            case let number as Double: self = Strict.number(number)
            case let list as [Any]: self = .list(list.map { Value(any: $0) })
            case let map as JSONObject: self = .object(Fields(any: map))
            default: self = .null
            }
        }
    }

    /// The fields of a JSON object in their order. A name given twice keeps its first place and its last value.
    struct Fields: Equatable {
        private(set) var names: [String] = []
        private var values: [Value] = []
        private var places: [Bytes: Int] = [:]

        init() {}

        /// The named values in this order; nil is left out.
        init(_ pairs: (String, Value?)...) { for (name, value) in pairs { self[name] = value } }

        init(any map: JSONObject) { for name in Json.sortedKeys(Array(map.keys)) { self[name] = Value(any: map[name]) } }

        var count: Int { names.count }

        /// Setting nil changes nothing: a field is never taken out.
        subscript(name: String) -> Value? {
            get { places[Crypto.utf8(name)].map { values[$0] } }
            set {
                guard let newValue = newValue else { return }
                let key = Crypto.utf8(name)
                if let at = places[key] { values[at] = newValue; return }
                places[key] = names.count
                names.append(name)
                values.append(newValue)
            }
        }

        /// These fields, then the other's, whose values count where both have one.
        func with(_ other: Fields) -> Fields {
            var out = self
            for (name, value) in other.all { out[name] = value }
            return out
        }

        var all: [(name: String, value: Value)] { zip(names, values).map { ($0, $1) } }

        var any: JSONObject { Dictionary(all.map { ($0.name, $0.value.any) }, uniquingKeysWith: { $1 }) }

        static func == (a: Fields, b: Fields) -> Bool { a.count == b.count && a.all.allSatisfy { b[$0.name] == $0.value } }
    }

    /// A pattern a whole text has to fit. Foundation's and not Swift's own: that one takes `K` (the Kelvin sign) for a K.
    struct Pattern {
        private let all: NSRegularExpression

        init(_ pattern: String) { all = try! NSRegularExpression(pattern: "\\A(?:" + pattern + ")\\z") }

        func fits(_ text: String) -> Bool { groups(text) != nil }

        /// The groups of a text that fits, beginning with 1 (0 is the whole text); nil where a group took no part.
        func groups(_ text: String) -> [String?]? {
            guard let match = all.firstMatch(in: text, range: NSRange(location: 0, length: text.utf16.count)) else { return nil }
            return (0..<match.numberOfRanges).map { Range(match.range(at: $0), in: text).map { String(text[$0]) } }
        }
    }

    enum Strict {
        /// Deeper than any word of ours: without an end, `[[[[…` from a stranger would overflow the stack.
        private static let deepest = 64
        /// 2^53 - 1, the largest whole number every platform reads alike.
        private static let largest = 9_007_199_254_740_991.0
        private static let digits = Array("0123456789abcdef".utf8)

        // MARK: bytes

        /// True for `bytes` bytes in lower-case hex.
        static func isHex(_ value: Value, _ bytes: Int) -> Bool {
            guard let text = value.text?.utf8, text.count == bytes * 2 else { return false }
            return text.allSatisfy { $0 >= 48 && $0 <= 57 || $0 >= 97 && $0 <= 102 }
        }

        /// The letters of base64url and nothing else.
        static func isLetters(_ text: String) -> Bool {
            !text.isEmpty && text.utf8.allSatisfy { $0 >= 48 && $0 <= 57 || $0 >= 65 && $0 <= 90 || $0 >= 97 && $0 <= 122 || $0 == 45 || $0 == 95 }
        }

        /// The bytes of a base64url text without padding in its one right spelling, `from` to `to` of them; else nil.
        static func b64url(_ value: Value?, _ from: Int, _ to: Int) -> Bytes? {
            guard let text = value?.text, text.utf8.count >= (from * 4 + 2) / 3, text.utf8.count <= (to * 4 + 2) / 3, isLetters(text),
                  let out = Crypto.fromB64url(text), out.count >= from, out.count <= to, Crypto.b64url(out).utf8.elementsEqual(text.utf8) else { return nil }
            return out
        }

        /// The bytes of a base64 text with its padding in its one right spelling; else nil.
        static func b64(_ text: String) -> Bytes? {
            guard let out = Crypto.fromB64Std(text), Crypto.b64Std(out).utf8.elementsEqual(text.utf8) else { return nil }
            return out
        }

        // MARK: reading JSON

        /// The object in these bytes, or nil when they are no UTF-8, no JSON or something other than an object.
        static func object(_ utf8: Bytes) -> Fields? {
            let text = Crypto.string(utf8)
            guard text.utf8.elementsEqual(utf8) else { return nil } // else a wrong byte was mended
            return (try? read(text))?.object
        }

        static func object(_ text: String) -> Fields? { (try? read(text))?.object }

        /// Throws when `text` is no JSON.
        static func read(_ text: String) throws -> Value {
            var reader = Reader(Array(text.utf16))
            let value = try reader.value(0)
            reader.space()
            if reader.at != reader.text.count { throw reader.bad }
            return value
        }

        /// Whole is what has no part after the point, whichever way it is written (1.0, 1e2), as on the PC; larger ones stay as they are.
        static func number(_ value: Double) -> Value { value == value.rounded() && abs(value) <= largest ? .whole(Int(value)) : .part(value) }

        private struct Reader {
            let text: [UInt16]
            var at = 0

            init(_ text: [UInt16]) { self.text = text }

            var bad: AutarkError { AutarkError("no JSON at \(at)") }
            private var peek: UInt16 { at < text.count ? text[at] : 0 }

            mutating func space() { while at < text.count, [0x20, 0x09, 0x0a, 0x0d].contains(text[at]) { at += 1 } }

            private mutating func next(_ letter: Unicode.Scalar) -> Bool {
                space()
                if peek != UInt16(letter.value) { return false }
                at += 1
                return true
            }

            mutating func value(_ depth: Int) throws -> Value {
                if depth > deepest { throw bad }
                if next("{") { return .object(try fields(depth)) }
                if next("[") { return .list(try items(depth)) }
                if next("\"") { return .text(try string()) }
                if word("true") { return .flag(true) }
                if word("false") { return .flag(false) }
                if word("null") { return .null }
                return try number()
            }

            private mutating func word(_ word: String) -> Bool {
                guard text[at...].starts(with: word.utf16) else { return false }
                at += word.utf16.count
                return true
            }

            private mutating func digits() throws -> Int {
                let from = at
                while peek >= 0x30, peek <= 0x39 { at += 1 }
                if at == from { throw bad }
                return at - from
            }

            private mutating func number() throws -> Value {
                let from = at
                if peek == 0x2d { at += 1 }
                let zero = peek == 0x30
                if try digits() > 1, zero { throw bad }
                if peek == 0x2e { at += 1; _ = try digits() }
                if peek == 0x65 || peek == 0x45 {
                    at += 1
                    if peek == 0x2b || peek == 0x2d { at += 1 }
                    _ = try digits()
                }
                guard let value = Double(String(decoding: text[from..<at], as: UTF16.self)) else { throw bad }
                return Strict.number(value)
            }

            private mutating func fields(_ depth: Int) throws -> Fields {
                var out = Fields()
                if next("}") { return out }
                repeat {
                    if !next("\"") { throw bad }
                    let name = try string()
                    if !next(":") { throw bad }
                    out[name] = try value(depth + 1)
                } while next(",")
                if !next("}") { throw bad }
                return out
            }

            private mutating func items(_ depth: Int) throws -> [Value] {
                var out: [Value] = []
                if next("]") { return out }
                repeat { out.append(try value(depth + 1)) } while next(",")
                if !next("]") { throw bad }
                return out
            }

            private mutating func string() throws -> String {
                var out: [UInt16] = []
                while at < text.count {
                    let c = text[at]
                    at += 1
                    if c == 0x22 { return String(decoding: out, as: UTF16.self) }
                    if c < 0x20 { throw bad }
                    out.append(c == 0x5c ? try escaped() : c)
                }
                throw bad
            }

            private mutating func escaped() throws -> UInt16 {
                if at >= text.count { throw bad }
                let c = text[at]
                at += 1
                switch c {
                case 0x22, 0x5c, 0x2f: return c
                case 0x62: return 0x08
                case 0x66: return 0x0c
                case 0x6e: return 0x0a
                case 0x72: return 0x0d
                case 0x74: return 0x09
                case 0x75: break
                default: throw bad
                }
                if at + 4 > text.count { throw bad }
                var code: UInt16 = 0
                for _ in 0..<4 {
                    guard text[at] < 128, let digit = Character(Unicode.Scalar(UInt8(text[at]))).hexDigitValue else { throw bad }
                    code = code << 4 | UInt16(digit)
                    at += 1
                }
                return code
            }
        }

        // MARK: writing JSON

        /// Throws for a number that is not whole: no word of ours has one.
        static func write(_ value: Value) throws -> String { try write(value, sorted: false) }

        /// The form signatures cover (the desktop's stable-json.ts): the names of every object sorted.
        static func stable(_ value: Value) throws -> String { try write(value, sorted: true) }

        private static func write(_ value: Value, sorted: Bool) throws -> String {
            var out: Bytes = []
            try write(&out, value, sorted)
            return Crypto.string(out)
        }

        private static func write(_ out: inout Bytes, _ value: Value, _ sorted: Bool) throws {
            switch value {
            case .null: out += Crypto.utf8("null")
            case .flag(let flag): out += Crypto.utf8(flag ? "true" : "false")
            case .whole(let whole): out += Crypto.utf8(String(whole))
            case .part: throw AutarkError("not written: a number that is not whole")
            case .text(let text): quote(&out, text)
            case .list(let list):
                out.append(0x5b)
                for (i, item) in list.enumerated() {
                    if i > 0 { out.append(0x2c) }
                    try write(&out, item, sorted)
                }
                out.append(0x5d)
            case .object(let fields):
                let all = sorted ? fields.all.sorted { $0.name.utf16.lexicographicallyPrecedes($1.name.utf16) } : fields.all
                out.append(0x7b)
                for (i, field) in all.enumerated() {
                    if i > 0 { out.append(0x2c) }
                    quote(&out, field.name)
                    out.append(0x3a)
                    try write(&out, field.value, sorted)
                }
                out.append(0x7d)
            }
        }

        private static func quote(_ out: inout Bytes, _ text: String) {
            out.append(0x22)
            for c in text.utf8 {
                switch c {
                case 0x22: out += [0x5c, 0x22]
                case 0x5c: out += [0x5c, 0x5c]
                case 0x08: out += [0x5c, 0x62]
                case 0x0c: out += [0x5c, 0x66]
                case 0x0a: out += [0x5c, 0x6e]
                case 0x0d: out += [0x5c, 0x72]
                case 0x09: out += [0x5c, 0x74]
                case ..<0x20: out += [0x5c, 0x75, 0x30, 0x30, digits[Int(c >> 4)], digits[Int(c & 15)]]
                default: out.append(c)
                }
            }
            out.append(0x22)
        }
    }
}
