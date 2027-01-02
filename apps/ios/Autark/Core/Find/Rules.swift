// Owns: the numbers of a pairing over the relays, the same on every device (the PC's shared/link/typed/rules.ts): how many tries, how
// long. Also the small shapes the two machines (Asker, Taker) and whoever uses them share.
// Never: a step of the ceremony.

/// The words of one talk. `said`: true once the other side has the word, false when it no longer can.
protocol FindLine: AnyObject {
    func say(_ word: Find.Fields, _ said: ((Bool) -> Void)?)
    func close()
}

/// Where a pairing runs: over the relays, in the home network, or both at once. A word may come twice.
protocol FindCarrier: AnyObject {
    /// Under the root the pairing began on.
    func send(_ body: Find.Fields)
    func talk(_ at: Find.Roots.Meeting, _ ear: Find.Rules.Ear) -> FindLine
}

extension Find {
    enum Rules {
        /// Wrong proofs until a request, a scan or a code is over; both sides count.
        static let tries = 3
        static let askEvery = 10_000
        /// So long after the first `ask` it also goes out, until somebody answers: whoever lets in may hear the relays only a moment later.
        static let askSoon = [1_000, 3_000, 6_000]
        /// A request, from its first `ask` to `done`; and how long a join code stands.
        static let requestFor = 5 * 60_000, codeFor = 30 * 60_000
        /// `take` goes out at once and again so long after its last time, until `point` comes.
        static let takeAgain = [4_000, 8_000, 18_000]
        /// The taker's side of a take that brought no right `mine` ends this long after its last sign.
        static let takeFor = 45_000
        /// Takes the asker looks at side by side, and how long it waits for the next piece of one.
        static let mostTakes = 8, pieceWithin = 15_000
        /// No `ask` for this long: the asker has gone, and its request leaves the screen.
        static let askGone = 30_000
        /// The talk stays open this long after its last word, so that word can be sent again and get its `got`.
        static let linger = 45_000

        /// This device: its public key (base64url) and its signature over a text (base64url). A throw ends the pairing.
        struct Me {
            let key: String
            let sign: (String) throws -> String
        }

        /// What both sides know once a proof was right. `id` and `key`: the one that lets in; `session`: what a `grant` is sealed under.
        struct Met {
            let id: String, key: String
            let session: Bytes
            let join: String
            let q: Bytes
        }

        /// One request as a screen may show it. Before a right proof only pc or phone is known of it. `q` alone can be taken by anybody
        /// who heard it: `q` and `rk` together are one request.
        struct Asked: Equatable {
            let q: String, rk: String, want: String, kind: String
            /// It is in the own network.
            let home: Bool
            let left: Int
            let checking: Bool, proven: Bool
        }

        /// What a talk brings: each whole word, whose `stored` lets the other side stop sending it, and every sign that it lives.
        struct Ear {
            let word: (_ word: Fields, _ stored: @escaping () -> Void) -> Void
            let sign: () -> Void
        }
    }
}
