// The one spelling of a key and of a signature in a person's device list (My ID), and whether a key signed a text, with the same answers
// as the desktop's apps/desktop/src/shared/person/keys.ts (vectors: Tests/CoreTests/PersonVectors.swift). Everything in the list comes
// from other devices, and a key is a name there: two spellings of one key would be two devices, one of them never removed. So a text is
// compared byte by byte (Swift compares strings by meaning: the Kelvin sign equals K) and base64url is taken only with its unused last
// bits at zero.
// A library's yes is not enough: on a key or a signature with a small part added the libraries do not agree (PersonPoint), and an iPhone's
// is another one than Android's and the PC's. So `signed` refuses those by itself, and what is left every library that is right answers alike.
// A key that is only named, and signs nothing, may be such a point: a removal that names one holds, here as on the PC.
// Every other type of the list asks for a PersonKey, so a text nobody looked at cannot get into it.
// Owns: which text is a key, a signature and the value of a join, and whether a key signed a text. Never: holds a private key.
import Foundation

struct PersonKey: Hashable, Comparable {
    let text: String

    /// nil when `value` is not the one spelling of a key a device can have.
    init?(_ value: Any?) {
        guard let text = value as? String, let bytes = PersonText.bytes(text, count: 32), PersonPoint.isPlain(bytes) else { return nil }
        self.text = text
    }

    var bytes: Bytes { PersonText.bytes(text, count: 32) ?? [] }

    /// By character code, as the desktop sorts them.
    static func < (a: PersonKey, b: PersonKey) -> Bool { a.text.utf8.lexicographicallyPrecedes(b.text.utf8) }

    /// Ed25519 over a message: key, message, signature.
    typealias Library = (Bytes, Bytes, Bytes) -> Bool
    static let library: Library = { Crypto.verify(publicKey: $0, message: $1, signature: $2) }

    /// Whether this key signed exactly `text`. The library is asked first because it is far faster: only a signature it takes costs the rest.
    func signed(_ text: String, _ signature: PersonSignature, library: Library = PersonKey.library) -> Bool {
        let key = bytes
        let both = signature.bytes
        guard library(key, Crypto.utf8(text), both), PersonPoint.isBelowOrder(Bytes(both.suffix(32))) else { return false }
        return PersonPoint.isInMainGroup(Bytes(both.prefix(32))) && PersonKey.ordinary.holds(key)
    }

    private static let ordinary = OrdinaryKeys(most: 2_000)
}

/// Keys found in the main group, so that each is worked out once and not for every signature of it.
private final class OrdinaryKeys {
    private let most: Int
    private let lock = NSLock()
    private var known = Set<Bytes>()

    init(most: Int) { self.most = most }

    func holds(_ key: Bytes) -> Bool {
        lock.lock()
        let held = known.contains(key)
        lock.unlock()
        if held { return true }
        guard PersonPoint.isInMainGroup(key) else { return false }
        lock.lock()
        if known.count >= most { known.removeAll() }
        known.insert(key)
        lock.unlock()
        return true
    }
}

struct PersonSignature: Hashable {
    let text: String

    /// nil when `value` is not the one spelling of a signature, or when it begins with a point of small order.
    init?(_ value: Any?) {
        guard let text = value as? String, let bytes = PersonText.bytes(text, count: 64), PersonPoint.isPlain(Bytes(bytes.prefix(32))) else { return nil }
        self.text = text
    }

    var bytes: Bytes { PersonText.bytes(text, count: 64) ?? [] }
}

/// Texts of the base64url alphabet, read as bytes and not as characters.
enum PersonText {
    /// The `count` bytes `text` stands for; nil for every other length, letter, padding, and for unused last bits that are not zero.
    static func bytes(_ text: String, count: Int) -> Bytes? {
        guard text.utf8.count == (count * 8 + 5) / 6 else { return nil }
        var out = Bytes()
        out.reserveCapacity(count)
        var held: UInt32 = 0
        var bits: UInt32 = 0
        for letter in text.utf8 {
            guard let six = value(letter) else { return nil }
            held = held << 6 | six
            bits += 6
            if bits >= 8 {
                bits -= 8
                out.append(UInt8(truncatingIfNeeded: held >> bits))
                held &= (1 << bits) - 1
            }
        }
        return held == 0 ? out : nil
    }

    /// The value of one join as it stands in `value`: that many letters of the alphabet.
    static func word(_ value: Any?, _ letters: ClosedRange<Int>) -> String? {
        guard let text = value as? String, letters.contains(text.utf8.count), text.utf8.allSatisfy({ self.value($0) != nil }) else { return nil }
        return text
    }

    private static func value(_ letter: UInt8) -> UInt32? {
        switch letter {
        case 65...90: return UInt32(letter) - 65
        case 97...122: return UInt32(letter) - 71
        case 48...57: return UInt32(letter) + 4
        case 45: return 62
        case 95: return 63
        default: return nil
        }
    }
}
