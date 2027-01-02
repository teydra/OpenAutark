// Owns: what the person reads while this phone shows a code to type on a device of the company (the wait level and OfferCode's sheet):
// the sentence, the digits as they stand on the screen and as VoiceOver reads them, and a name or reason of a device that has not proven
// itself yet; and what a key press makes of the field for an older device's four digits. Ported from relay/CodeWords.java.
// Never: keeps, logs or sends a code.
import Foundation

public enum CodeWords {
    /// "4 5 3 6", and eight digits as two groups: "4536 8127". Digits 0-9 only.
    public static func spaced(_ code: String?) -> String {
        let digits = only(code)
        return digits.count == 8 ? "\(digits.prefix(4)) \(digits.suffix(4))" : spoken(digits)
    }

    /// One by one: "4 5 3 6 8 1 2 7".
    public static func spoken(_ code: String?) -> String { only(code).map(String.init).joined(separator: " ") }

    private static func only(_ code: String?) -> String { (code ?? "").filter { $0.isASCII && $0.isNumber } }

    public static func type(_ pcName: String) -> String { "Type this code on \(pcName)." }

    /// After nine typed digits or an opened link: no name of the device that answered stands beside the code.
    public static let typeThere = "Type this code on your other device."

    // The way over the public relays: the four digits are typed there, then a person presses Accept.
    static let typeThese = "Type these digits on a device of the company"
    static let whereThere = "There, open Settings › Devices: “Somebody wants to join”."
    static let accept = "Now press Accept on a device of the company: Settings › Devices."
    static func right(scanned: Bool) -> String { (scanned ? "The QR code fits" : "The digits are right") + ". " + accept }
    /// Beside the four, when a device with an older version answered too.
    static func older(_ eight: String) -> String { "Older version? It asks for eight digits: " + spaced(eight) }

    /// A text the other side wrote and has not proven yet, as the screen shows it: without characters nobody sees (they turn the reading
    /// direction or hide in a word), and four or more numbers with no letter between them as "•", so that it never reads as a code.
    /// "Galaxy S23" stays, "4-8-2-1 asks" is "•-•-•-• asks".
    static func unproven(_ text: String) -> String {
        var out = [Unicode.Scalar]()
        var run = [Int]() // where the numbers since the last letter stand
        func letter() {
            if run.count >= 4 { for at in run { out[at] = "•" } }
            run.removeAll()
        }
        for scalar in text.unicodeScalars {
            if scalar.properties.isDefaultIgnorableCodePoint && !scalar.properties.isVariationSelector { continue }
            switch scalar.properties.generalCategory {
            case .decimalNumber, .letterNumber, .otherNumber: run.append(out.count)
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: letter()
            default: break
            }
            out.append(scalar)
        }
        letter()
        return String(String.UnicodeScalarView(out))
    }

    /// `company`: one deleted from this phone. A device there mostly lets it in again by itself.
    public static func again(_ company: String) -> String { "Adding \(company) again. If one of your devices there asks, type this code." }

    /// The company's page starts the request ("Add to this phone").
    public static func offer(_ company: String, _ pcName: String) -> String { "To add \(company.isEmpty ? "this company" : company), type this code on \(pcName)." }

    /// The field after `text` replaced `range` (UTF-16, as UITextField counts) of `now`; nil: it stays as it is. The person reads the four
    /// digits off the other device and types them one by one: nothing is pasted or filled in.
    public static func keyed(_ now: String, _ range: NSRange, _ text: String) -> String? {
        guard range.location >= 0, range.length >= 0, NSMaxRange(range) <= now.utf16.count else { return nil }
        if text.isEmpty { return (now as NSString).replacingCharacters(in: range, with: "") }
        guard text.count == 1, let digit = text.first, digit.isASCII, digit.isNumber else { return nil }
        let next = (now as NSString).replacingCharacters(in: range, with: text)
        return next.count <= 4 ? next : nil
    }
}
