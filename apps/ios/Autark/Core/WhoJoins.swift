// Owns: the question "Who joins this company?" as the app shows it for a Company ID, the same as Android's (pair/PairScreens.java who, name):
// the names this phone has in its companies, the field for a new one, what counts as a name, and what the company said against the one before.
// Never: sends a name, or picks one by itself.
import Foundation

/// Who joins with a Company ID, as the person said it. `fresh`: a new person there, never someone who is in the company already.
public struct Joiner: Equatable {
    public let name: String
    public let fresh: Bool
    public init(name: String, fresh: Bool) { self.name = name; self.fresh = fresh }
}

public struct WhoJoins: Equatable {
    private let german: Bool
    public var create: String { german ? "Neues Konto erstellen" : "Create new account" }
    public var join: String { german ? "Beitreten" : "Join" }
    public var backLabel: String { german ? "Zurück" : "Back" }
    /// The company may have taken this phone in while its answer got lost: then the name is there, and only this says it is the same person.
    public var already: String { german ? "Ich bin schon in dieser Firma" : "I'm already in this company" }
    static let nameMax = 80

    /// The names this phone has in its companies; none: the field for a new one stands alone.
    public let accounts: [String]
    /// The field for a new name is open.
    public private(set) var naming: Bool
    public private(set) var name: String
    /// Why the company did not take the name before; "" once another one is typed.
    public private(set) var note: String

    /// `before`: the name the company did not take, `note`: its reason. It stands in the field to be changed.
    public init(accounts: [String], before: Joiner? = nil, note: String? = nil, german: Bool = false) {
        self.german = german
        self.accounts = accounts
        self.naming = accounts.isEmpty || note != nil
        self.name = before?.name ?? ""
        self.note = german ? WhoJoins.germanNote(note ?? "") : note ?? ""
    }

    public var title: String { naming ? create : (german ? "Wer tritt dieser Firma bei?" : "Who joins this company?") }
    public var line: String {
        if german { return naming ? "Dein Name in dieser Firma. Jemand dort bestätigt ihn im nächsten Schritt." : "Jemand in der Firma bestätigt deine Auswahl im nächsten Schritt." }
        return naming ? "Your name in this company. Someone there confirms it next." : "Someone in the company confirms it next."
    }

    /// The local sentence for digits or opened links; otherwise the known answers in request-people.ts.
    private static func germanNote(_ note: String) -> String {
        if note == RemotePair.nameOrEarlier {
            return "Der Name ist vielleicht schon vergeben oder eine frühere Anfrage ist noch offen. Nimm einen anderen Namen, warte eine Minute oder nutze den QR-Code."
        }
        if note.hasPrefix("Someone called "), note.hasSuffix(" is already in this company. Use another name – or My ID, if that is you.") {
            return "In dieser Firma gibt es schon jemanden mit diesem Namen. Nimm einen anderen Namen oder, wenn du das bist, Meine ID."
        }
        if note.hasPrefix("More than one person here is called "), note.hasSuffix(". Join with My ID instead.") {
            return "Mehrere Personen in der Firma haben diesen Namen. Nutze stattdessen Meine ID."
        }
        return note
    }

    /// A name has a letter: digits alone are an ID.
    public static func named(_ name: String) -> Bool {
        name.unicodeScalars.contains {
            guard !$0.properties.isDefaultIgnorableCodePoint else { return false }
            switch $0.properties.generalCategory {
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: return true
            default: return false
            }
        }
    }
    public var ready: Bool { WhoJoins.named(name) }

    public mutating func typed(_ text: String) {
        // The PC's limit is in UTF-16 units. Do not cut a character in half.
        var next = ""
        for character in text {
            if next.utf16.count + String(character).utf16.count > WhoJoins.nameMax { break }
            next.append(character)
        }
        if next != name { name = next; note = "" }
    }

    public mutating func opensField() { naming = true }

    /// The arrow back: from the field to the names; false when nothing stands before it.
    public mutating func back() -> Bool {
        if !naming || accounts.isEmpty { return false }
        naming = false
        note = ""
        return true
    }
}
