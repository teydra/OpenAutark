// Owns: one pairing with the company a code names (identity-sync P5: a Company ID or My ID) on its own thread, its texts for the wait
// level ("Finding a device of the company…", then "Joining <company> as <person>'s device – accept it where the same code shows." with
// the 4-digit code) and, when it fails, the reason. The finished pairing goes to the caller through `done` (the app hops to the main
// thread there). Ported from pair/PairRun.java.
// Never: stores the pairing, retries by itself, or reports anything after cancel().
import Foundation

public enum PairRun {
    /// What the wait level shows: a line, and the 4-digit code once a device of the company answered.
    public struct Wait: Equatable {
        public var line: String
        public var code: String?
        public init(line: String, code: String?) { self.line = line; self.code = code }
    }

    /// Starts the pairing; `status` hears the texts, `done` gets the pairing, or nil and the reason when it failed.
    /// `have`: the keys of the companies this phone holds already, `mark`: its device mark (AboutPhone), `back`: its goodbye from before, `person`: who joins with a Company ID.
    public static func start(code: String, name: String, connector: WebSocketConnector, relay: String = ConnectionAddress.defaultRelay, have: [String] = [], mark: String? = nil,
                             back: ((_ pub: String) -> JSONObject?)? = nil, person: String? = nil, status: @escaping (Wait) -> Void, done: @escaping (Paired?, String?) -> Void) -> Pairing {
        let running = Pairing()
        status(Wait(line: "Finding a device of the company through Autark's meeting server…", code: nil))
        spawn("autark-pair") {
            var result: Paired? = nil
            var reason: String? = nil
            do {
                result = try PhonePairing.pair(relay: relay, code: code, name: name, pairing: running, connector: connector, have: have, mark: mark, back: back, person: person, codes: { digits, _, joining in
                    if !running.cancelled { status(Wait(line: "\(joining) – accept it where the same code shows.", code: digits)) }
                })
            } catch {
                reason = (error as? AutarkError)?.message ?? "Pairing failed."
            }
            if running.cancelled { return }
            done(result, reason)
        }
        return running
    }
}
