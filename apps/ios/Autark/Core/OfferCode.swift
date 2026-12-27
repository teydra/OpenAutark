// Owns: what the sheet over the page shows while a request runs that a tap on "Add to this phone" started (AppOffers): the sentence and
// the code the person types on a device of that company. It stands from the first code of the open request until that request ended or
// was cancelled; for a company deleted from this phone it comes a moment later, because a device there mostly lets it in by itself.
// The app keeps one of these on its main thread; the view only draws `card`. Android: OfferCode.java.
// Never: gives the code to the page (it may be another company's), a log or the disk, or takes a word of a request that is over.
import Foundation

public struct OfferCode: Equatable {
    public struct Card: Equatable {
        /// The company's key.
        public let key: String
        public let line: String
        public let code: String
    }

    /// How long a company deleted from this phone may take it in again before the code shows.
    public static let quiet: TimeInterval = 3

    /// On the screen now; nil: no sheet.
    public private(set) var card: Card?
    private var open: (key: String, name: String, again: Bool)?
    /// Not due yet.
    private var held: Card?

    public init() {}

    public static func == (a: OfferCode, b: OfferCode) -> Bool { a.card == b.card && a.held == b.held && a.open?.key == b.open?.key }

    /// A request to the company `key` goes out; `again`: it was deleted from this phone.
    public mutating func starts(_ key: String, name: String, again: Bool) {
        open = (key: key, name: name, again: again)
        card = nil
        held = nil
    }

    /// The request to `key` says something (PairRun). True: its code is held back, and `due` belongs after `quiet`.
    public mutating func hears(_ key: String, _ wait: PairRun.Wait) -> Bool {
        guard let open = open, open.key == key, let code = wait.code else { return false }
        let line = open.again && wait.there ? CodeWords.again(open.name) : wait.there ? CodeWords.offer(open.name, wait.pcName) : wait.line
        let next = Card(key: key, line: line, code: code)
        if open.again && card == nil { held = next; return true }
        card = next // also the new code of a second request
        return false
    }

    /// `quiet` is over for the request to `key`.
    public mutating func due(_ key: String) {
        guard let next = held, next.key == key else { return }
        card = next
        held = nil
    }

    /// The request to `key` is over: accepted, declined, out of time, failed or cancelled.
    public mutating func ends(_ key: String) {
        guard open?.key == key else { return }
        open = nil
        card = nil
        held = nil
    }
}
