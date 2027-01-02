// Owns: what the one field "Enter a code" accepts (identity-sync P5) – a Company ID or My ID, typed ("482 913 076") or as the QR's pair
// link (https://openautark.com/pair/#<company key>#<nine digits>, an older PC's without the key; apps/desktop/src/shared/api/methods-phone.ts
// PHONE_PAIR_LINK; iOS Universal Links open it here, the custom scheme autark://pair/<the same> is the fallback), the 9th digit the Luhn
// check digit of the first 8 so a typo is caught before anything is sent (the desktop's shared/company/codes.ts readCode, same words) –
// and the origin comparison for the local entrance (http://127.0.0.1:<port>); scanned(): what a QR may carry. Ported from ConnectionAddress.java.
// Never: persists what was typed, takes a pair link of another host, or reads a link with a damaged key as its digits alone.
import Foundation

/// Which company a pairing is for: its nine digits (a Company ID or My ID) and, when a link or this phone itself knew it, the company's
/// key. With the key only a device of exactly this company counts; the digits alone name none for certain (PhonePairing asks the person).
/// A key that came with a link another app opened (`opened`) narrows the search and vouches for nothing: the pairing goes as after digits alone.
public struct PairCode: Equatable {
    public let digits: String
    /// The raw Ed25519 public key, base64url; nil when only digits were given.
    public let company: String?
    /// Another app opened this one with the key: nobody scanned it here.
    public let opened: Bool
    /// The text of a company's QR code that names the device showing it; `digits` is empty then.
    public let qr: String?
    public init(digits: String, company: String? = nil, opened: Bool = false, qr: String? = nil) { self.digits = digits; self.company = company; self.opened = opened && company != nil; self.qr = qr }
}

public enum ConnectionAddress {
    /// Autark's own meeting server (apps/desktop/src/shared/model/relay.ts DEFAULT_RELAY).
    public static let defaultRelay = "wss://telecoding-relay.onrender.com/autark"
    /// The QR a device of the company shows: this plus the company's key, # and the nine digits (the site openautark.com).
    static let pairLink = "https://openautark.com/pair/#"
    /// QR codes of PCs before the move to openautark.com (the old Meta Jarvis address, which now forwards there).
    static let metaPairLink = "https://metajarvis.teydralab.com/autark/pair/#"
    /// The spelling before the site page (no slash before #); older QR codes still carry it.
    static let oldPairLink = "https://metajarvis.teydralab.com/autark/pair#"
    /// The custom-scheme fallback: autark://pair/<what stands behind the # of the link>.
    static let appScheme = "autark://pair/"

    /// A pair link whose key part is damaged (cut, retyped): never read as the digits alone.
    static let incomplete = AutarkError("This link is not complete. Scan the QR code again.")

    /// What the field or a link names: nine digits, spaces or dashes allowed ("482 913 076"), or the pair link that carries them – with
    /// the company's key before them, or digits alone (an older PC's); throws with a short sentence else.
    public static func code(_ text: String?) throws -> PairCode {
        let value = plain(text)
        if Find.Qr.begins(value) {
            guard Find.Qr.read(value)?.want == .company else { throw incomplete }
            return PairCode(digits: "", qr: value)
        }
        guard let tail = linkTail(value) else { return PairCode(digits: try digits(value)) }
        let parts = tail.split(separator: "#", omittingEmptySubsequences: false).map { String($0) }
        if parts.count == 1 && onlyDigits(tail) { return PairCode(digits: try digits(tail)) }
        guard parts.count == 2, isKey(parts[0]), let nine = try? digits(parts[1]) else { throw incomplete }
        if Crypto.shiftedCompanyId(nine), !Crypto.matchesCompany(parts[0], code: nine) { throw incomplete }
        return PairCode(digits: nine, company: parts[0])
    }

    /// The code of an opened pair link (Universal Link, an older PC's link, or autark://pair/<code>), its key marked as opened, else nil; throws only for a link that is not complete.
    public static func fromLink(_ url: String?) throws -> PairCode? {
        try ours(plain(url)).map { PairCode(digits: $0.digits, company: $0.company, opened: true, qr: $0.qr) }
    }

    /// What a pair link of ours carries, opened or scanned; nil for any other text.
    private static func ours(_ value: String) throws -> PairCode? {
        let known = Find.Qr.begins(value) || value.hasPrefix(pairLink) || value.hasPrefix(metaPairLink) || value.hasPrefix(oldPairLink) || value.lowercased().hasPrefix(appScheme)
        if !known { return nil }
        do { return try code(value) } catch {
            if let reason = error as? AutarkError, reason == incomplete { throw reason }
            return nil
        }
    }

    /// The first address in a pasted text ("Join us: https://… – see you"), up to the next space or line and without the full stop or
    /// bracket behind it, else the text itself: what fromLink() then reads.
    public static func address(_ text: String) -> String {
        text.range(of: "[a-z]{1,20}://[^\\s\\p{Z}]*[a-z0-9]", options: [.regularExpression, .caseInsensitive]).map { String(text[$0]) } ?? text
    }

    /// The digits of a pasted number, nine at most ("" when it has none); nil for any other text. Around the number everything that is no
    /// letter, no digit and no plus sign is left out: "(482 913 076)." is one, "My ID: 482 913 076" and "+43 660 123" are not. In it stand
    /// 0-9 with spaces, dashes and the invisible marks some apps copy along, or nine of them in threes with full stops; an IP address, a
    /// date and most amounts have those elsewhere.
    public static func number(_ text: String) -> String? {
        let scalars = Array(text.unicodeScalars)
        guard let first = scalars.firstIndex(where: counts), let last = scalars.lastIndex(where: counts) else { return "" }
        let inner = scalars[first...last], digits = inner.filter(isDigit)
        let threes = inner.count == 11 && digits.count == 9 && inner[first + 3] == "." && inner[first + 7] == "."
        guard digits.count <= 9, threes || inner.allSatisfy({ isDigit($0) || separates($0) }) else { return nil }
        return String(String.UnicodeScalarView(digits))
    }

    private static func isDigit(_ c: Unicode.Scalar) -> Bool { "0"..."9" ~= c }
    private static func separates(_ c: Unicode.Scalar) -> Bool {
        c.properties.isWhitespace || c.properties.generalCategory == .dashPunctuation || c.properties.generalCategory == .format
    }
    private static func counts(_ c: Unicode.Scalar) -> Bool {
        let letterOrDigit: [Unicode.GeneralCategory] = [.uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter, .decimalNumber]
        return c == "+" || letterOrDigit.contains(c.properties.generalCategory)
    }

    /// The digits the code field holds once its text went from shown to text: typed ones as they come, a pasted number of nine in the place
    /// of all others, a shorter one where it was put; nil when something else was pasted, or a number that makes more than nine digits with the others. The field hands over its whole text only, so
    /// what came in is what differs from before. Where the two begin or end alike that can be read two ways: then the check digit decides, and behind or in front of all others comes first.
    public static func entered(_ text: String, over shown: String) -> String? {
        let scalars = text.unicodeScalars, all = String(String.UnicodeScalarView(scalars.filter(isDigit)))
        let old = String(String.UnicodeScalarView(shown.unicodeScalars.filter(isDigit)))
        if let nine = number(text), nine.count == 9 { return nine }
        // Typing puts in one character at a time; the field may still hold a letter that was dropped.
        let odd = scalars.filter { !isDigit($0) && !separates($0) }.count
        if odd < 2 && added(all, to: old).count < 2 { return String(all.prefix(9)) }
        let ways = text.hasPrefix(shown) ? [false, true] : [true, false]
        let numbers = ways.compactMap { number(added(text, to: shown, inFront: $0)) }, nines = numbers.filter { $0.count == 9 }
        if numbers.isEmpty { return nil }
        return nines.first(where: Crypto.pairingCode) ?? nines.first ?? (all.count > 9 ? nil : all)
    }

    /// What stands in text and not in shown: behind the part both begin with, or, inFront, before the part both end with.
    private static func added(_ text: String, to shown: String, inFront: Bool = false) -> String {
        let most = min(text.count, shown.count)
        let start = zip(text, shown).prefix { $0.0 == $0.1 }.count, end = zip(text.reversed(), shown.reversed()).prefix { $0.0 == $0.1 }.count
        return String(text.dropFirst(inFront ? min(start, most - end) : start).dropLast(inFront ? end : min(end, most - start)))
    }

    /// Digits as a person writes them, with spaces or dashes.
    private static func onlyDigits(_ text: String) -> Bool { text.allSatisfy { $0.isNumber || $0.isWhitespace || $0 == "-" } }

    /// A scanned QR's text: the pair link of this host, or the nine digits alone ("482 913 076"); anything else nil; throws only for a link that is not complete.
    public static func scanned(_ text: String?) throws -> PairCode? {
        let value = plain(text)
        if !value.isEmpty && onlyDigits(value) { return try? code(value) }
        return try ours(value)
    }

    /// Trimmed, and a # the system wrote as %23 (iOS may do so with the second one of a link) as itself.
    private static func plain(_ text: String?) -> String {
        (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "%23", with: "#")
    }

    /// What a pair link carries behind its address ("<key>#<nine digits>" or the digits alone); nil when `value` is no link.
    /// The app's scheme comes first, because "/pair/#" stands in autark://pair/#… too. There a # may stand before the key as it does in the
    /// web link; before the digits alone it means that the key is missing, so it stays and the link is not complete.
    private static func linkTail(_ value: String) -> String? {
        if value.lowercased().hasPrefix(appScheme) {
            let tail = value.dropFirst(appScheme.count), after = tail.dropFirst()
            return String(tail.hasPrefix("#") && after.contains("#") ? after : tail)
        }
        for mark in ["/pair/#", "/pair#"] { if let at = value.range(of: mark) { return String(value[at.upperBound...]) } }
        return nil
    }

    /// Exactly a raw 32-byte key in base64url, as a certificate names its company.
    private static func isKey(_ text: String) -> Bool {
        guard text.utf8.count == 43, let raw = Crypto.fromB64url(text) else { return false }
        return raw.count == 32 && Crypto.b64url(raw) == text
    }

    private static func digits(_ text: String) throws -> String {
        let digits = text.filter { !$0.isWhitespace && $0 != "-" }
        if digits.isEmpty || !digits.allSatisfy({ $0.isASCII && $0.isNumber }) { throw AutarkError("Enter the 9-digit Company ID or My ID.") }
        if digits.count != 9 { throw AutarkError("A code has 9 digits.") }
        if !Crypto.pairingCode(digits) { throw AutarkError("This code has a typo. Check the digits.") }
        return digits
    }

    /// True when `url` has the origin `origin` (scheme, host and port; the default port counts as none).
    public static func sameOrigin(_ origin: String?, _ url: String?) -> Bool {
        guard let origin = origin, let url = url, let target = originOf(url) else { return false }
        return origin == target
    }

    static func originOf(_ url: String) -> String? {
        guard let parts = URLComponents(string: url), let scheme = parts.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = parts.host?.lowercased(), parts.user == nil, parts.password == nil else { return nil }
        if let port = parts.port, port == 0 || port > 65535 { return nil }
        let isDefault = parts.port == nil || parts.port == (scheme == "https" ? 443 : 80)
        return "\(scheme)://\(host)" + (isDefault ? "" : ":\(parts.port!)")
    }
}
