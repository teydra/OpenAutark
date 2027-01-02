// Owns: one pairing with the company a code names (identity-sync P5: a Company ID or My ID) on its own thread, its texts for the wait
// level ("Finding a device of the company…", then "Joining <company> as <person>'s device. Type this code on <device>." and the code, or
// after nine typed digits or an opened link "Type this code on your other device." without a word of the device that answered; an older device shows the code too and has an Accept, and then the person first types that code here) and, when it
// fails, the reason. The finished pairing goes to the caller through `done` (the app hops to the main thread there).
// Ported from pair/PairRun.java.
// Never: shows a name beside eight digits, stores the pairing, retries by itself, says what an older device calls itself before its code was typed, or reports anything after cancel().
import Foundation

public enum PairRun {
    /// What the wait level shows: a line, and the code once a device of the company answered; `there`: the person types it on that device;
    /// `asks`: the line is a question, and the person types the code an older device shows (Pairing.typed).
    public struct Wait: Equatable {
        public var line: String
        public var code: String?
        public var asks: Bool
        public var there: Bool
        /// The device the code is typed on; "" without `there` and with eight digits.
        public var pcName: String
        /// A smaller line under the code; "" for none.
        public var note: String
        public init(line: String, code: String?, asks: Bool = false, there: Bool = false, pcName: String = "", note: String = "") {
            self.line = line; self.code = code; self.asks = asks; self.there = there; self.pcName = pcName; self.note = note
        }
    }

    static let finding = "Finding a device of the company through Autark's meeting server…", findingHere = "Finding a device of the company…", findingQr = "Asking the device that shows this QR code…"
    static let again = "No connection yet. Trying again, this can take half a minute…"
    public static let question = "Which code does your other device show?"
    public static let hint = "Type the 4 digits you see there. No code there? Then a different device answered: cancel."
    public static let wrong = "That is not the code of this request. Look again."
    public static let notSame = "Not the same code. The device that answered is not yours. Try the QR code."

    /// Starts the pairing; `status` hears the texts, `done` gets the pairing, or nil and the reason when it failed.
    /// `company`: the company's key, from its link or from this phone itself; without it, or with one from a link another app opened (`opened`), the code has eight digits.
    /// `have`: the keys of the companies this phone holds already, `mark`: its device mark (AboutPhone), `back`: its goodbye from before, `person`: who joins with a Company ID;
    /// `who`: without one, or when the company does not take it (`note`: its reason), the app asks and answers with the pairing's `joins`.
    /// `qr`: the text of a QR code that names its device; `code` is empty then. Whoever gets a pairing says with its `stored` whether it is kept.
    public static func start(code: String, company: String? = nil, opened: Bool = false, name: String, connector: WebSocketConnector, relay: String = ConnectionAddress.defaultRelay, have: [String] = [], mark: String? = nil,
                             back: ((_ pub: String) -> JSONObject?)? = nil, person: String? = nil, qr: String? = nil, who: ((_ note: String?) -> Void)? = nil, status: @escaping (Wait) -> Void, done: @escaping (Paired?, String?) -> Void) -> Pairing {
        let running = Pairing(), alone = PhonePairing.digitsAlone(company, opened: opened)
        running.whoJoins = who
        let answered = Locked(false) // a code or a question stands on the screen: it stays there
        running.lostTry = { [weak running] in
            if running?.cancelled == false, !answered.value { status(Wait(line: again, code: nil)) }
        }
        let four = Locked<String?>(nil)
        running.shows = { [weak running] show in
            if running?.cancelled != false { return }
            answered.value = true
            switch show {
            case .digits(let digits):
                four.value = digits
                status(Wait(line: CodeWords.typeThese, code: digits, there: true, note: CodeWords.whereThere))
            case .older(let eight):
                if let digits = four.value { status(Wait(line: CodeWords.typeThese, code: digits, there: true, note: eight.map(CodeWords.older) ?? CodeWords.whereThere)) }
            case .right(let scanned): status(Wait(line: CodeWords.right(scanned: scanned), code: nil))
            }
        }
        status(Wait(line: qr != nil ? findingQr : company == nil && Finding.here != nil ? findingHere : finding, code: nil))
        spawn("autark-pair") {
            var result: Paired? = nil
            var reason: String? = nil
            do {
                result = try PhonePairing.pair(relay: relay, code: code, company: company, opened: opened, name: name, pairing: running, connector: connector, have: have, mark: mark, back: back, person: person, qr: qr, codes: { digits, pcName, joining, there in
                    if running.cancelled { return }
                    answered.value = true
                    guard let digits = digits else { return status(Wait(line: question, code: nil, asks: true)) }
                    if there && alone { return status(Wait(line: CodeWords.typeThere, code: digits, there: true)) }
                    if there { return status(Wait(line: "\(joining). \(CodeWords.type(pcName))", code: digits, there: true, pcName: pcName)) }
                    status(Wait(line: alone ? "\(joining). Now press Accept on \(pcName)." : "\(joining) – accept it where the same code shows.", code: digits))
                })
            } catch {
                reason = (error as? AutarkError)?.message ?? "Pairing failed."
            }
            if running.cancelled { return running.stored(false) }
            done(result, reason)
        }
        return running
    }
}
